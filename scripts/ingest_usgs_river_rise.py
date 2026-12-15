#!/usr/bin/env python3
"""USGS river stage rate of rise (Puerto Rico) → NWS hydromet plane.

Sudden river-level rise is the first observable sign of a flash flood at a gauge, and
it is visible at gauges NWS has never given flood thresholds. This ingest reads the last
few hours of USGS instantaneous values every refresh and grades how fast each stream is
rising (:mod:`aguayluz.hazard_adapters.river_rise`).

Per run:

1. ``GET /ogcapi/v0/collections/continuous/items`` for the PR bounding box, once for
   gage height (``00065``) and once for discharge (``00060``), over the last
   ``window_hours``. Each response is SHA-256-frozen before it is parsed; a page that
   names a ``next`` link is followed.
2. Arithmetic: SOURCE = RETAINED (instantaneous stage/discharge at a stream gauge) +
   EXCLUDED (reservoirs, lakes, canals, other statistics, withheld values, excluded
   qualifiers, duplicates, spikes, secondary series) + UNRESOLVED (no site, time or
   parseable value), or the run fails closed.
3. Per stream site: rise over 15 min / 1 h / 3 h, rate, discharge ratio, time to NWPS
   action/minor stage (same-datum gauges only) and a rise class, written to
   ``data/river_rise_state.jsonl`` with a 25-point 15-minute grid.
4. A RAPID or FLASH rise opens a ``USGS_RISE:`` episode; revisions only on escalation,
   the first projected minor-stage crossing, or closure.
5. Each episode revision gets a ``SAME_WATERSHED`` edge (``POINT_IN_POLYGON``) to every
   located PRASA intake and filtration plant in the gauge's HUC10, from the hydro feature
   inventory (``--hydro-dir``, default ``<data-dir>/hydro``). The edge cites the inventory
   files it was read from by their byte SHA-256. Retained revisions written before an edge
   existed get it on the next run. Same watershed only: not a flow path, never exposure.
   While the inventory's full-resolution HUC10 boundary check
   (``huc10_boundary_check.json``) matches every file it read, a new edge also records
   ``spatial_state`` (``FULLY_WITHIN`` when both ends are clear of every other HUC10,
   ``UNRESOLVED`` otherwise) and each end's distance, and cites the check. Edges already
   on the plane are not rewritten.

Rise episodes promote to WEATHER_HAZARD alerts in
:mod:`aguayluz.alert_promotion.river_rise` once calibration enables promotion.

Usage:
    python scripts/ingest_usgs_river_rise.py              # live, keyless (USGS_API_KEY optional)
    python scripts/ingest_usgs_river_rise.py --dry-run
    python scripts/ingest_usgs_river_rise.py --src tests/fixtures/usgs_river_rise --now 2026-11-27T00:03:36Z
"""
from __future__ import annotations

import json
import statistics
import sys
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parent.parent
_SRC = REPO / "src"
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

from aguayluz.hazard_adapters import river_rise as adapter  # noqa: E402
from aguayluz.hazard_plane import (  # noqa: E402
    EntityKind,
    EvidenceClass,
    HazardRecord,
    HazardRelationship,
    Manifestation,
    RecordStatus,
    RelationshipType,
    SpatialState,
    source_arithmetic,
)
from aguayluz.hydro_watershed import SOURCE_SYSTEM as INVENTORY_SYSTEM  # noqa: E402
from aguayluz.hydro_watershed import (  # noqa: E402
    WatershedInputs,
    load_watershed_index,
    usgs_gauge_feature_id,
)
from aguayluz.hydromet import store  # noqa: E402
from aguayluz.outdoor.runner import Built, RunContext, base_parser, iso, run_ingest  # noqa: E402

SOURCE_ID = "usgs_river_rise"
SOURCE_SYSTEM = "USGS Water Data OGC API (continuous)"
STATE_FILE = "river_rise_state.jsonl"
MAX_PAGES = 20
#: Manifestation namespace and authority for the hydro-inventory files a SAME_WATERSHED
#: edge cites (``HYDROMET:hydro_inventory:<sha>``).
INVENTORY_SOURCE_ID = "hydro_inventory"
INVENTORY_AUTHORITY = "AguaYLuz hydro feature inventory (WBD HUC10 point-in-polygon placement)"


def _key(pcode: str, page: int) -> str:
    return f"continuous_{pcode}.json" if page == 1 else f"continuous_{pcode}_p{page}.json"


def _next_link(payload: bytes) -> str | None:
    try:
        doc = json.loads(payload)
    except ValueError:
        return None
    for link in (doc.get("links") or []) if isinstance(doc, dict) else []:
        if isinstance(link, dict) and link.get("rel") == "next" and link.get("href"):
            return str(link["href"])
    return None


def prune_snapshots(ctx: RunContext) -> int:
    """Delete this source's raw snapshots that no committed manifestation references."""
    folder = ctx.paths.snapshot_dir(SOURCE_ID)
    if ctx.args.dry_run or not folder.is_dir():
        return 0
    prefix = f"HYDROMET:{SOURCE_ID}:"
    kept = {m.byte_sha256 for m in store.load_manifestations(ctx.paths.data_dir)
            if m.manifestation_id.startswith(prefix)}
    removed = 0
    for path in folder.iterdir():
        if path.is_file() and path.name.split(".", 1)[0] not in kept:
            path.unlink()
            removed += 1
    return removed


def acquire(ctx: RunContext) -> None:
    from aguayluz.usgs_water_api import api_headers

    prune_snapshots(ctx)
    query = dict(ctx.source.get("query") or {})
    codes = query.pop("parameter_code", list(adapter.PARAMETER_CODES))
    hours = float(ctx.args.history_hours or ctx.source.get("window_hours") or 6)
    start = ctx.now - timedelta(hours=hours)
    url = ctx.source["endpoints"]["continuous"]
    headers = {"Accept": "application/geo+json", **api_headers()}
    for pcode in codes:
        params = {"f": "json", **query, "parameter_code": pcode,
                  "datetime": f"{iso(start)}/{iso(ctx.now)}"}
        page, next_url = 1, None
        while page <= MAX_PAGES:
            response = ctx.get(next_url or url, key=_key(pcode, page),
                               params=None if next_url else params, headers=headers,
                               record_id=f"continuous?parameter_code={pcode}&page={page}")
            next_url = None if ctx.offline else _next_link(response.payload)
            if ctx.offline:
                if not (ctx.args.src.is_dir() and (ctx.args.src / _key(pcode, page + 1)).is_file()):
                    break
            elif next_url is None:
                break
            page += 1


def load_assets(path: Path) -> dict[str, dict[str, Any]]:
    """USGS surface-water assets by bare site number."""
    assets: dict[str, dict[str, Any]] = {}
    for row in store.read_jsonl(path):
        asset_id = str(row.get("asset_id") or "")
        if asset_id.startswith("USGS_"):
            assets[asset_id[len("USGS_"):]] = row
    return assets


def _relationships(record: HazardRecord, asset_id: str | None, binding: Any,
                   manifestation_ids: list[str]) -> list[HazardRelationship]:
    rels: list[HazardRelationship] = []
    if asset_id:
        rels.append(HazardRelationship(
            relationship_id=store.relationship_id(record.record_id, "SAME_LOCATION", asset_id),
            subject_id=record.record_id,
            predicate=RelationshipType.SAME_LOCATION,
            object_id=asset_id,
            object_kind=EntityKind.FACILITY,
            evidence_class=EvidenceClass.STABLE_ID,
            source_manifestation_ids=manifestation_ids,
            effective_from=record.observed_from,
            method="usgs.monitoring_location_id == utility_assets.asset_id[USGS_]",
        ))
    target = (binding.geoid or binding.candidate_geoid) if binding is not None else None
    if target:
        rels.append(HazardRelationship(
            relationship_id=store.relationship_id(record.record_id, "SPATIALLY_INTERSECTS", target),
            subject_id=record.record_id,
            predicate=RelationshipType.SPATIALLY_INTERSECTS,
            object_id=target,
            object_kind=EntityKind.MUNICIPALITY,
            evidence_class=binding.evidence_class,
            source_manifestation_ids=manifestation_ids,
            effective_from=record.observed_from,
            distance_m=binding.distance_m,
            method=binding.method,
            spatial_state=binding.spatial_state,
        ))
    return rels


def _inventory_url(path: Path, data_dir: Path) -> str:
    """Where the file lives in the repository: repo-relative, or ``data/…`` for a data dir elsewhere."""
    resolved = path.resolve()
    if resolved.is_relative_to(REPO):
        return resolved.relative_to(REPO).as_posix()
    if resolved.is_relative_to(data_dir.resolve()):
        return (Path("data") / resolved.relative_to(data_dir.resolve())).as_posix()
    return resolved.as_posix()


#: Key of the boundary-check manifestation among the inventory manifestations.
BOUNDARY_KEY = "huc10_boundary_check"


def boundary_check_state(inputs: WatershedInputs) -> str:
    """``current`` when the full-resolution check matches every file it read, else ``stale`` or ``absent``."""
    if inputs.boundary is None:
        return "absent"
    return "current" if inputs.boundary.current else "stale"


def _inventory_manifestations(inputs: WatershedInputs, now: datetime,
                              data_dir: Path) -> dict[str, Manifestation]:
    """One manifestation per inventory file, hashing the exact bytes the index was built from.

    The HUC10 boundary check is included only while it is current, since only then does an
    edge use it. No snapshot is kept: the files are committed, so git history holds every
    hashed version.
    """
    files = dict(inputs.files)
    if inputs.boundary is not None and inputs.boundary.current:
        files[BOUNDARY_KEY] = inputs.boundary.file
    return {
        key: store.freeze_bytes(
            INVENTORY_SOURCE_ID, file.payload,
            source_authority=INVENTORY_AUTHORITY, source_system=INVENTORY_SYSTEM,
            source_record_id=file.path.name, source_url=_inventory_url(file.path, data_dir),
            retrieved_at=now, record_count=file.rows,
        )
        for key, file in files.items()
    }


def _boundary_phrase(verdict: dict[str, Any], band_m: float) -> str:
    """How far a placement is from another HUC10, as the full-resolution check found it."""
    if verdict.get("distance_m") is None:
        return f"farther than {band_m} m from another HUC10"
    phrase = f"{verdict['state']}, {verdict['distance_m']} m from HUC10 {verdict['nearest_other_huc10']}"
    if verdict.get("accuracy_m") is not None:
        phrase += f", coordinates ±{verdict['accuracy_m']} m"
    return phrase


def _watershed_relationships(record: HazardRecord, inputs: WatershedInputs,
                             manifestations: dict[str, Manifestation]) -> list[HazardRelationship]:
    """``SAME_WATERSHED`` edges from a rise revision to the intakes and plants in its HUC10.

    Both ends were placed by point-in-polygon in the same WBD HUC10 polygon, so the evidence
    is ``POINT_IN_POLYGON`` and the edge cites the gauge file and the facility's file. It
    says nothing about flow direction, exposure or effect.

    While the full-resolution boundary check is current, the edge also records its verdict:
    ``spatial_state`` is ``FULLY_WITHIN`` when both ends are ``AGREES`` (same HUC10 at both
    resolutions, clear of the simplification band and of the coordinates' published accuracy)
    and ``UNRESOLVED`` otherwise; the method gives each end's distance, and the edge cites
    the check. With no check, or a stale one, ``spatial_state`` stays unset.
    """
    site = record.source_record_id
    huc10, facilities = inputs.index.resolve(site)
    if not huc10:
        return []
    gauge = manifestations["gauge"].manifestation_id
    check = inputs.boundary if inputs.boundary is not None and inputs.boundary.current else None
    gauge_verdict = check.boundary(usgs_gauge_feature_id(site)) if check else None
    edges = []
    for facility in facilities:
        cites = [gauge, manifestations[facility.feature_type].manifestation_id]
        method = (f"hydro inventory: USGS {site} and {facility.feature_type} {facility.feature_id} "
                  f"both point-in-polygon in WBD HUC10 {huc10} (simplified polygons); "
                  "same watershed, not a flow path")
        state = None
        if check is not None and gauge_verdict is not None:
            verdict = check.boundary(facility.feature_id)
            clear = gauge_verdict["state"] == verdict["state"] == "AGREES"
            state = SpatialState.FULLY_WITHIN if clear else SpatialState.UNRESOLVED
            method += (f"; full-resolution WBD check: gauge {_boundary_phrase(gauge_verdict, check.band_m)}; "
                       f"{facility.feature_type} {_boundary_phrase(verdict, check.band_m)}")
            cites.append(manifestations[BOUNDARY_KEY].manifestation_id)
        edges.append(HazardRelationship(
            relationship_id=store.relationship_id(record.record_id, "SAME_WATERSHED", facility.feature_id),
            subject_id=record.record_id,
            predicate=RelationshipType.SAME_WATERSHED,
            object_id=facility.feature_id,
            object_kind=EntityKind.FACILITY,
            evidence_class=EvidenceClass.POINT_IN_POLYGON,
            source_manifestation_ids=cites,
            effective_from=record.observed_from,
            method=method,
            spatial_state=state,
        ))
    return edges


def _add_watershed_edges(ctx: RunContext, built: Built, loaded: list[HazardRecord],
                         pruned_events: set[str]) -> dict[str, Any]:
    """Add the missing SAME_WATERSHED edges for this run's revisions and the retained ones.

    An edge id is fixed by revision, predicate and facility, so an edge already on the plane
    is never re-added and a second run adds nothing. Only the inventory manifestations that a
    new edge cites are added.
    """
    inputs = load_watershed_index(ctx.args.hydro_dir or (ctx.paths.data_dir / "hydro"))
    if inputs is None:
        return {"inventory": "absent", "boundary_check": "absent", "edges_added": 0, "backfilled": 0,
                "sites_unresolved": []}
    manifestations = _inventory_manifestations(inputs, ctx.now, ctx.paths.data_dir)
    known = {r.relationship_id for r in store.load_relationships(ctx.paths.data_dir)}
    known.update(r.relationship_id for r in built.relationships)
    new_ids = {r.record_id for r in built.records}
    revisions = [r for r in loaded if r.canonical_event_id.startswith(adapter.CANONICAL_PREFIX)
                 and r.canonical_event_id not in pruned_events] + built.records
    added = backfilled = 0
    unresolved: set[str] = set()
    cited: set[str] = set()
    for record in revisions:
        if inputs.index.resolve(record.source_record_id)[0] is None:
            unresolved.add(record.source_record_id)
            continue
        for edge in _watershed_relationships(record, inputs, manifestations):
            if edge.relationship_id in known:
                continue
            known.add(edge.relationship_id)
            built.relationships.append(edge)
            cited.update(edge.source_manifestation_ids)
            added += 1
            if record.record_id not in new_ids:
                backfilled += 1
    built.manifestations.extend(m for m in manifestations.values() if m.manifestation_id in cited)
    return {"inventory": "present", "boundary_check": boundary_check_state(inputs), "edges_added": added,
            "backfilled": backfilled, "sites_unresolved": sorted(unresolved)}


def _nwps_summary(nwps: dict[str, Any] | None) -> dict[str, Any] | None:
    if not nwps:
        return None
    return {
        "lid": nwps.get("lid"),
        "flood_category": nwps.get("flood_category"),
        "thresholds": {k: (v or {}).get("stage") for k, v in (nwps.get("thresholds") or {}).items()},
        "observed_stage": (nwps.get("observed") or {}).get("stage"),
        "observed_at": (nwps.get("observed") or {}).get("valid_time"),
    }


def _percentile(values: list[float], q: float) -> float | None:
    if not values:
        return None
    if len(values) == 1:
        return round(values[0], 1)
    return round(statistics.quantiles(values, n=100, method="inclusive")[int(q) - 1], 1)


def build(ctx: RunContext, responses: list) -> Built:
    from aguayluz.hydromet.spatial import MunicipioIndex

    config = adapter.load_thresholds(ctx.args.thresholds)
    classes = adapter.promotion_classes(config)
    defaults = config["defaults"]
    documents = [json.loads(r.payload) for r in responses]
    features = adapter.features_of(documents)
    assets = load_assets(ctx.args.assets or (ctx.paths.data_dir / "utility_assets.jsonl"))
    stream_sites = {site for site, row in assets.items() if row.get("asset_subtype") == "stream_gage"}
    collected = adapter.collect(features, stream_sites, defaults["excluded_qualifiers"],
                                float(defaults["spike_ft"]))
    nwps_by_site = {str(r["usgs_id"]): r for r in store.load_gauge_state(ctx.paths.data_dir)
                    if r.get("usgs_id")}
    previous = {str(r.get("site_no")): r for r in store.read_jsonl(ctx.paths.data_dir / STATE_FILE)}
    records = store.load_records(ctx.paths.data_dir)
    current = store.current_by_event(records, adapter.CANONICAL_PREFIX)
    open_heads: dict[str, HazardRecord] = {}
    closed_end: dict[str, datetime] = {}
    for record in current.values():
        site = record.source_record_id
        if record.status == RecordStatus.ACTIVE:
            open_heads[site] = record
        elif record.effective_to is not None and (site not in closed_end or record.effective_to > closed_end[site]):
            closed_end[site] = record.effective_to

    index = MunicipioIndex.from_geojson(ctx.args.municipios)
    manifestation_ids = [r.manifestation.manifestation_id for r in responses]
    stage_manifestation = next((r.manifestation.manifestation_id for r in responses
                                if r.key.startswith(f"continuous_{adapter.STAGE}")),
                               manifestation_ids[0] if manifestation_ids else "")
    built = Built(arithmetic={})
    built.referenced = set(manifestation_ids)
    actions: dict[str, int] = {}
    class_counts: dict[str, int] = {}
    state_counts: dict[str, int] = {}
    latencies: list[float] = []

    for site in sorted(set(collected.stage) | set(open_heads)):
        asset = assets.get(site) or {}
        settings = adapter.site_settings(config, site)
        nwps = nwps_by_site.get(site)
        context = adapter.SiteContext(
            site=site, asset_id=f"USGS_{site}" if asset else None,
            name=asset.get("asset_name") or (open_heads[site].title_raw if site in open_heads else None),
            latitude=asset.get("lat"), longitude=asset.get("lon"), nwps=nwps,
        )
        binding = index.bind_point(asset.get("lon"), asset.get("lat"), asset.get("municipality")) \
            if asset else None
        row: dict[str, Any] | None = None
        if site in collected.stage:
            row = adapter.analyse_site(context, collected.stage[site],
                                       collected.discharge.get(site, []), ctx.now, settings)
        prev = previous.get(site) or {}
        not_before = closed_end.get(site)
        step = adapter.advance_episode(
            open_heads.get(site), row, ctx.now, settings, classes,
            previous_quiet_since=prev.get("quiet_since"),
            not_before=not_before + timedelta(minutes=int(defaults["grid_minutes"])) if not_before else None,
        )
        actions[step.action] = actions.get(step.action, 0) + 1
        episode_head = open_heads.get(site)
        if step.action in {"open", "revise", "close"} and step.material and step.event_id:
            latest_time = adapter.parse_time(((row or {}).get("latest") or {}).get("time"))
            observed_to = latest_time or (episode_head.observed_to if episode_head else ctx.now) or ctx.now
            record = adapter.episode_record(
                step.event_id, step.material, row or {}, context, stage_manifestation,
                supersedes=episode_head.record_id if episode_head and step.action != "open" else None,
                observed_to=observed_to,
                effective_to=step.end if step.action == "close" else None,
                municipality_id=binding.geoid if binding else None,
                binding_evidence=binding.evidence_class.value if binding else None,
                closed_reason=step.closed_reason,
                include_series=step.action in {"open", "close"},
            )
            built.records.append(record)
            built.relationships.extend(_relationships(record, context.asset_id, binding,
                                                      [stage_manifestation]))
            episode_head = record
        if row is None:
            continue

        class_counts[row["rise_class"]] = class_counts.get(row["rise_class"], 0) + 1
        state_counts[row["data_state"]] = state_counts.get(row["data_state"], 0) + 1
        if row.get("latency_minutes") is not None:
            latencies.append(float(row["latency_minutes"]))
        episode = None
        if episode_head is not None:
            values = episode_head.normalized_values
            episode = {
                "canonical_event_id": episode_head.canonical_event_id,
                "record_id": episode_head.record_id,
                "onset": values.get("onset"),
                "peak_class": values.get("peak_class"),
                "minor_within_60m": values.get("minor_within_60m", False),
                "status": "closed" if episode_head.status == RecordStatus.TERMINATED else "open",
                "end": iso(episode_head.effective_to) if episode_head.effective_to else None,
            }
        built.state_rows.append({
            "site_no": site,
            "asset_id": context.asset_id,
            "name": context.name,
            "latitude": context.latitude,
            "longitude": context.longitude,
            "municipio": binding.municipio if binding else None,
            "geoid": binding.geoid if binding else None,
            "candidate_municipio": binding.candidate_municipio if binding else None,
            "binding_evidence": binding.evidence_class.value if binding else "UNRESOLVED",
            "binding_method": binding.method if binding else "no_utility_asset",
            "nwps": _nwps_summary(nwps),
            "time_series_ids": collected.time_series_ids.get(site, {}),
            "latest": row["latest"],
            "latency_minutes": row["latency_minutes"],
            "data_state": row["data_state"],
            "rise_class": row["rise_class"],
            "class_reasons": row["class_reasons"],
            "metrics": row["metrics"],
            "projection": row["projection"],
            "datum_check": row.get("datum_check"),
            "thresholds_applied": row["thresholds_applied"],
            "rising_since": row["rising_since"],
            "quiet_since": step.quiet_since if episode and episode["status"] == "open" else None,
            "episode": episode if episode and episode["status"] == "open" else None,
            "site_note": settings.get("note"),
            "series": row["series"],
            "manifestation_ids": manifestation_ids,
            "retrieved_at": iso(ctx.now),
        })

    cutoff = ctx.now - timedelta(days=float(ctx.source.get("retention_days")
                                            or defaults.get("retention_days", 35)))

    def retain(record: HazardRecord) -> bool:
        if record.status != RecordStatus.TERMINATED:
            return True
        return record.effective_to is None or record.effective_to >= cutoff

    built.retain_event = retain
    # Events this run's retention drops take their edges with them: do not backfill those.
    superseded_now = {r.supersedes_record_id for r in built.records}
    pruned_events = {event_id for event_id, head in store.current_by_event(records, adapter.CANONICAL_PREFIX).items()
                     if head.record_id not in superseded_now and not retain(head)}
    watershed = _add_watershed_edges(ctx, built, records, pruned_events)
    built.arithmetic = source_arithmetic(collected.source, collected.retained,
                                         collected.excluded, collected.unresolved)
    rising = sorted(f"{r['site_no']} {r['rise_class']}" for r in built.state_rows
                    if r["rise_class"] in {"RAPID_RISE", "FLASH_RISE"})
    built.counts = {
        "outcomes": dict(sorted(collected.outcomes.items())),
        "stream_sites": len(built.state_rows),
        "rise_classes": dict(sorted(class_counts.items())),
        "data_states": dict(sorted(state_counts.items())),
        "episode_actions": dict(sorted(actions.items())),
        "new_revisions": len(built.records),
        "latency_minutes_p50": _percentile(latencies, 50),
        "latency_minutes_p90": _percentile(latencies, 90),
        "watershed": watershed,
        "promotion_enabled": bool((config.get("promotion") or {}).get("enabled")),
        "calibration_status": (config.get("calibration") or {}).get("status"),
    }
    built.message = (
        f"USGS river rise: {collected.source} feature(s), {len(built.state_rows)} stream site(s), "
        f"classes {built.counts['rise_classes']}, {len(built.records)} new revision(s), "
        f"latency p50 {built.counts['latency_minutes_p50']} min; rising: {rising or 'none'} "
        f"(run {iso(ctx.now)})"
    )
    return built


def _parser():
    ap = base_parser(__doc__.split("\n\n")[0])
    ap.add_argument("--assets", type=Path, default=None, help="default <data-dir>/utility_assets.jsonl")
    ap.add_argument("--thresholds", type=Path, default=None,
                    help="default config/river_rise_thresholds.v1.json")
    ap.add_argument("--municipios", type=Path, default=None)
    ap.add_argument("--history-hours", type=float, default=None,
                    help="window to read (default: the registry's window_hours)")
    ap.add_argument("--hydro-dir", type=Path, default=None,
                    help="hydro feature inventory for SAME_WATERSHED edges "
                         "(default <data-dir>/hydro; absent means no edges)")
    return ap


def main(argv: list[str] | None = None) -> int:
    return run_ingest(source_id=SOURCE_ID, authority=adapter.SOURCE_AUTHORITY,
                      system=SOURCE_SYSTEM, argv=argv, description=__doc__.split("\n\n")[0],
                      acquire=acquire, build=build, parser=_parser(), state_file=STATE_FILE)


if __name__ == "__main__":
    raise SystemExit(main())
