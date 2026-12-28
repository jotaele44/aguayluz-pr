"""River rate-of-rise promoter (aguayluz.alert_promotion.river_rise).

Episode revision chains are CONSTRUCTED with the adapter's own ``episode_record`` for USGS
50043000 (Río de la Plata at Proyecto La Plata, Aibonito — a real stream gauge bound to
NWPS AIBP4). The NWPS chain is built from the real AIBP4 capture the hydromet promoter
tests use, editing only the category and valid time. Flash-flood warnings are constructed
in the exact ``service_events`` shape ``ingest_nws_alerts.py`` writes.

The same-watershed (HUC10) cases read the committed hydro feature inventory
(``data/hydro/features_gauge``, ``features_intake``, ``features_treatment_plant``) as built
from the real sources, like ``test_hydro_inventory.py``. The two extra gauges carry their
real ``utility_assets`` name, coordinates and municipio: 50049620 (Quebrada Margarita,
Guaynabo; its HUC10 holds one PRASA plant and no intake) and 50011111 (Laguna Chiquita,
Salinas; its HUC10 holds neither).

The boundary-check cases read the committed full-resolution check
(``data/hydro/huc10_boundary_check.json``), which the scheduled refresh never rewrites, and
CONSTRUCT checks for the states it does not hold at these gauges (a placement near another
HUC10, a gauge that is not clear, a stale check).
"""
from __future__ import annotations

import copy
import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from aguayluz import hydro_inventory as hi
from aguayluz.alert_promotion import GENERATED_MARKERS, build_all_alerts
from aguayluz.alert_promotion.hydromet import HydrometInputs
from aguayluz.alert_promotion.river_rise import (
    BOUNDARY_CLEAR,
    CLOSED_RETENTION,
    RIVER_RISE_MARKER,
    flash_flood_windows,
    river_rise_alerts,
)
from aguayluz.alert_validation import validate_alerts
from aguayluz.hazard_adapters import nwps_gauges
from aguayluz.hazard_adapters import river_rise as rr
from aguayluz.hydro_watershed import (
    BOUNDARY_CHECK_FILE,
    BOUNDARY_STATES,
    BoundaryCheck,
    InventoryFile,
    WatershedIndex,
    build_watershed_index,
    load_boundary_check,
    usgs_gauge_feature_id,
)
from aguayluz.impact import build_asset_index

FIXTURES = Path(__file__).parent / "fixtures"
HYDRO = Path(__file__).resolve().parent.parent / "data" / hi.HYDRO_DIR
SITE = "50043000"
T0 = datetime(2026, 10, 7, 12, 0, tzinfo=timezone.utc)
CTX = rr.SiteContext(SITE, f"USGS_{SITE}", "Rio De La Plata At Proyecto La Plata, Pr", 18.16, -66.228889)
MARGARITA = rr.SiteContext("50049620", "USGS_50049620", "Qda. Margarita At Caparra Inter. Nr Guaynabo, Pr",
                           18.415528, -66.103361)
CHIQUITA = rr.SiteContext("50011111", "USGS_50011111", "Laguna Chiquita At Jobanes, Pr", 17.938023, -66.257112)
#: site → (municipio, GEOID), from data/geo/pr_municipios.geojson.
BINDING = {SITE: ("Aibonito", "72009"), MARGARITA.site: ("Guaynabo", "72061"),
           CHIQUITA.site: ("Salinas", "72123")}


def _features(kind: str) -> list[dict]:
    return hi.read_jsonl(HYDRO / hi.FEATURES_FILE.format(kind))


GAUGES = _features("gauge")
FACILITIES = _features("intake") + _features("treatment_plant")
WATERSHED = build_watershed_index(GAUGES, FACILITIES)


def in_huc10(huc10: str, kind: str) -> list[str]:
    """Facility ids of one type in a HUC10, read straight from the inventory rows."""
    return sorted(r["feature_id"] for r in FACILITIES
                  if r.get("huc10") == huc10 and r.get("feature_type") == kind)


def by_watershed(alert) -> list[str]:
    return [a for a in alert.linked_asset_ids if a.startswith(("INTAKE:", "PLANT:"))]


def no_flow_claim(notes: str) -> bool:
    return not any(word in notes.lower() for word in ("downstream", "upstream", "affected"))


def row(ctx: rr.SiteContext = CTX, **over) -> dict:
    municipio, geoid = BINDING[ctx.site]
    base = {
        "site_no": ctx.site, "asset_id": ctx.asset_id, "name": ctx.name,
        "latitude": ctx.latitude, "longitude": ctx.longitude,
        "municipio": municipio, "geoid": geoid, "binding_evidence": "POINT_IN_POLYGON_WITH_ALIAS",
        "data_state": "OK", "rise_class": "RAPID_RISE",
        "latest": {"time": rr.iso(T0 + timedelta(hours=1))},
        "metrics": {"rise_15m_ft": 0.6, "rise_1h_ft": 2.4, "rise_3h_ft": 2.6, "rate_ft_per_h": 2.3},
        "projection": {"to_minor_minutes": None}, "datum_check": "PASS",
    }
    base.update(over)
    return base


def episode(steps: list[tuple[str, float, bool]], *, closed_at: float | None = None,
            minor_at: int | None = None, ctx: rr.SiteContext = CTX):
    """steps: [(peak_class, hours_after_T0, minor_flag)] → chain, oldest first."""
    event_id = rr.canonical_event_id(ctx.site, T0)
    chain, head = [], None
    for i, (peak, hours, minor) in enumerate(steps):
        closed = closed_at is not None and i == len(steps) - 1
        material = rr.material_state(ctx.site, rr.iso(T0), peak, minor, closed)
        r = row(ctx, projection={"to_minor_minutes": 35.0} if minor_at == i else {"to_minor_minutes": None})
        head = rr.episode_record(event_id, material, r, ctx, "HYDROMET:usgs_river_rise:x",
                                 supersedes=head.record_id if head else None,
                                 observed_to=T0 + timedelta(hours=hours),
                                 effective_to=T0 + timedelta(hours=closed_at) if closed else None,
                                 municipality_id=r["geoid"], binding_evidence="POINT_IN_POLYGON_WITH_ALIAS",
                                 closed_reason="receded" if closed else None)
        chain.append(head)
    return chain


def nwps_chain(steps):
    gauges = json.loads((FIXTURES / "nwps_pr_gauges_sample.json").read_text())["gauges"]
    entry0 = next(g for g in gauges if g["lid"] == "AIBP4")
    detail = nwps_gauges.compact_detail(json.loads((FIXTURES / "nwps_gauge_details" / "AIBP4.json").read_text()))
    records, prev = [], None
    for category, hours in steps:
        entry = copy.deepcopy(entry0)
        entry["status"]["observed"]["floodCategory"] = category
        entry["status"]["observed"]["validTime"] = rr.iso(T0 + timedelta(hours=hours))
        record = nwps_gauges.normalize(entry, detail, "HYDROMET:nwps_gauges:x",
                                       supersedes_record_id=prev.record_id if prev else None)
        records.append(record)
        prev = record
    return records


def ffw(area: str, start_h: float, end_h: float) -> dict:
    local = timezone(timedelta(hours=-4))
    return {
        "event_id": "AYL_EVT_20261007_nws_ffw", "event_type": "unknown",
        "status_text": "event='Flash Flood Warning' severity=Severe sender='NWS San Juan PR'",
        "affected_area": area,
        "start_time": (T0 + timedelta(hours=start_h)).astimezone(local).isoformat(),
        "end_time": (T0 + timedelta(hours=end_h)).astimezone(local).isoformat(),
    }


def inputs(records, *, state=None, promotion=True, now=None, gauge_state=None, watershed=None,
           boundary=None):
    return HydrometInputs(records=records, gauge_state=gauge_state or [],
                          now=now or T0 + timedelta(hours=2),
                          river_rise_state=[state if state is not None else row()],
                          river_rise_promotion=promotion, watershed=watershed,
                          watershed_boundary=boundary)


#: The committed full-resolution HUC10 boundary check.
CHECK = load_boundary_check(HYDRO)


def constructed_check(rows: list[dict], *, current: bool = True) -> BoundaryCheck:
    """A CONSTRUCTED check listing ``rows``; its one input matches unless ``current`` is False."""
    payload = json.dumps({"rows": rows}).encode()
    file = InventoryFile("huc10_boundary_check", HYDRO / BOUNDARY_CHECK_FILE,
                         hashlib.sha256(payload).hexdigest(), len(rows), payload)
    stated = {"path": "data/hydro/features_gauge.jsonl", "byte_sha256": "0" * 64,
              "matches_committed_file": current}
    return BoundaryCheck(file, {"band_m": 41.9}, {r["feature_id"]: r for r in rows}, (stated,))


def check_head(check: BoundaryCheck) -> str:
    return (f"Full-resolution WBD check (data/hydro/{BOUNDARY_CHECK_FILE}, sha256 "
            f"{check.file.byte_sha256[:12]}, band 41.9 m): ")


def same_but_notes(alert, plain) -> bool:
    """Every field but ``validation_notes`` is the same: the check flags, it never filters."""
    return alert.model_dump(exclude={"validation_notes"}) == plain.model_dump(exclude={"validation_notes"})


def test_nothing_is_raised_until_calibration_enables_promotion():
    assert river_rise_alerts(inputs(episode([("RAPID_RISE", 1, False)]), promotion=False)) == []
    assert river_rise_alerts(None) == []


def test_uncorroborated_rise_stays_below_critical_and_needs_review():
    (rapid,) = river_rise_alerts(inputs(episode([("RAPID_RISE", 1, False)])))
    assert rapid.alert_id == f"AYL_ALR_20261007{RIVER_RISE_MARKER}{SITE}_1200"
    assert (rapid.severity, rapid.review_status, rapid.status) == (2, "needs_review", "active")
    assert rapid.module_id == "WEATHER_HAZARD" and rapid.evidence_tier == "T2"
    assert rapid.covert_flags == ["watershed_effect"]
    assert rapid.coord_confidence == "exact" and rapid.asset_id == f"USGS_{SITE}"
    assert "Not corroborated" in rapid.validation_notes
    (flash,) = river_rise_alerts(inputs(episode([("RAPID_RISE", 1, False), ("FLASH_RISE", 1.5, False)])))
    assert flash.severity == 3 and flash.review_status == "needs_review"


def test_flash_flood_warning_in_the_same_municipio_corroborates():
    chain = episode([("RAPID_RISE", 1, False), ("FLASH_RISE", 1.5, False)])
    events = [ffw("Aibonito, PR; Cayey, PR", -1, 2)]
    (alert,) = river_rise_alerts(inputs(chain), events)
    assert alert.severity == 4 and alert.review_status == "accepted" and alert.confidence == 75
    assert "Flash Flood Warning for Aibonito, Cayey" in alert.validation_notes
    (rapid,) = river_rise_alerts(inputs(episode([("RAPID_RISE", 1, False)])), events)
    assert rapid.severity == 3  # RAPID + 1 never reaches the critical floor


def test_warning_elsewhere_or_outside_the_episode_does_not_corroborate():
    chain = episode([("FLASH_RISE", 1, False)])
    (other,) = river_rise_alerts(inputs(chain), [ffw("Mayaguez, PR", -1, 2)])
    assert other.severity == 3
    (early,) = river_rise_alerts(inputs(chain), [ffw("Aibonito, PR", -6, -3)])
    assert early.severity == 3
    advisory = dict(ffw("Aibonito, PR", -1, 2), status_text="event='Flood Advisory' severity=Minor")
    (adv,) = river_rise_alerts(inputs(chain), [advisory])
    assert adv.severity == 3


def test_warning_areas_are_parsed_without_the_pr_suffix_and_accents():
    (window,) = flash_flood_windows([ffw("Mayagüez, PR;  Moca, PR", 0, 1)])
    assert window.municipios == ("Mayagüez", "Moca")
    assert "MAYAGUEZ" in window.municipio_keys and "MOCA" in window.municipio_keys
    assert flash_flood_windows([{"status_text": "event='Flash Flood Warning'"}]) == []


def test_nwps_flood_category_at_minor_corroborates_but_action_does_not():
    gauge_state = [{"lid": "AIBP4", "usgs_id": SITE}]
    minor = nwps_chain([("no_flooding", 0), ("minor", 0.75)])
    chain = episode([("FLASH_RISE", 1, False)])
    (alert,) = river_rise_alerts(inputs(chain + minor, gauge_state=gauge_state))
    assert alert.severity == 4
    assert "NWPS gauge AIBP4 at minor" in alert.validation_notes
    action = nwps_chain([("no_flooding", 0), ("action", 0.75)])
    (only_action,) = river_rise_alerts(inputs(chain + action, gauge_state=gauge_state))
    assert only_action.severity == 3


def test_minor_stage_projection_corroborates():
    chain = episode([("RAPID_RISE", 1, False), ("FLASH_RISE", 1.25, True)], minor_at=1)
    (alert,) = river_rise_alerts(inputs(chain))
    assert alert.severity == 4
    assert "minor stage in 35 min" in alert.validation_notes


def test_closed_episode_reports_closed_then_ages_out():
    chain = episode([("RAPID_RISE", 1, False), ("RAPID_RISE", 4, False)], closed_at=3.5)
    (alert,) = river_rise_alerts(inputs(chain, now=T0 + timedelta(days=2)))
    assert alert.status == "closed" and alert.end_at == rr.iso(T0 + timedelta(hours=3.5))
    assert "Closed: receded" in alert.validation_notes
    later = T0 + timedelta(hours=3.5) + CLOSED_RETENTION + timedelta(hours=1)
    assert river_rise_alerts(inputs(chain, now=later)) == []


def test_stale_or_unbound_rise_is_routed_to_review_even_when_corroborated():
    chain = episode([("FLASH_RISE", 1, False)])
    events = [ffw("Aibonito, PR", 0, 2)]
    (stale,) = river_rise_alerts(inputs(chain, state=row(data_state="STALE")), events)
    assert stale.review_status == "needs_review" and "stale" in stale.validation_notes
    unbound = row(municipio=None, candidate_municipio="Cayey", binding_evidence="UNRESOLVED")
    (alert,) = river_rise_alerts(inputs(chain, state=unbound), events)
    assert alert.municipalities == ["Cayey"] and alert.review_status == "needs_review"


def test_alerts_validate_and_register_in_the_engine():
    chain = episode([("RAPID_RISE", 1, False), ("FLASH_RISE", 1.5, True)], minor_at=1)
    alerts = river_rise_alerts(inputs(chain), [ffw("Aibonito, PR", 0, 2)])
    assert alerts and all(r.valid for r in validate_alerts([a.model_dump() for a in alerts]))
    uncorroborated = river_rise_alerts(inputs(episode([("RAPID_RISE", 1, False)])))
    assert all(r.valid for r in validate_alerts([a.model_dump() for a in uncorroborated]))
    assert RIVER_RISE_MARKER in GENERATED_MARKERS
    assets = [json.loads(line) for line in (FIXTURES / "usgs_river_rise" / "utility_assets.jsonl").read_text().splitlines()]
    out = build_all_alerts([ffw("Aibonito, PR", 0, 2)], [], {}, assets, hydromet=inputs(chain))
    rise = [a for a in out if RIVER_RISE_MARKER in a.alert_id]
    assert len(rise) == 1 and f"USGS_{SITE}" in rise[0].linked_asset_ids
    index = build_asset_index(assets)
    (linked,) = river_rise_alerts(inputs(chain), [], None, index)
    assert linked.linked_asset_ids[0] == f"USGS_{SITE}"
    shed = build_all_alerts([ffw("Aibonito, PR", 0, 2)], [], {}, assets,
                            hydromet=inputs(chain, watershed=WATERSHED))
    (rise,) = [a for a in shed if RIVER_RISE_MARKER in a.alert_id]
    assert rise.covert_flags == ["watershed_effect", "intake_dependency"]
    assert f"USGS_{SITE}" in rise.linked_asset_ids and by_watershed(rise)
    assert all(r.valid for r in validate_alerts([rise.model_dump()]))


def test_rise_links_intakes_and_plants_in_the_same_huc10():
    huc10 = "2101000507"  # Río de la Plata at Proyecto La Plata
    intakes, plants = in_huc10(huc10, "intake"), in_huc10(huc10, "treatment_plant")
    assert intakes and plants
    chain = episode([("RAPID_RISE", 1, False)])
    (alert,) = river_rise_alerts(inputs(chain, watershed=WATERSHED))
    (plain,) = river_rise_alerts(inputs(chain))
    assert set(intakes + plants + [f"USGS_{SITE}"]) <= set(alert.linked_asset_ids)
    assert by_watershed(alert) == sorted(intakes + plants)
    # Toma La Plata Aibonito; La Plata de Aibonito (Nueva)
    assert {"INTAKE:PRASA:WI0001386MCS0124", "PLANT:PRASA:WTP0000091CDM0701"} <= set(alert.linked_asset_ids)
    assert alert.covert_flags == ["watershed_effect", "intake_dependency"]
    assert alert.sectors_impacted == ["water"]
    notes = alert.validation_notes
    assert f"Same watershed (HUC10 {huc10}): {len(intakes)} PRASA intakes (" in notes
    assert f"and {len(plants)} PRASA filtration plants (" in notes
    assert "Toma La Plata Aibonito" in notes and "SAME_WATERSHED, POINT_IN_POLYGON" in notes
    assert "A HUC10 is not a flow path" in notes and no_flow_claim(notes)
    # The link changes nothing about how the rise is graded or reviewed.
    assert (alert.severity, alert.review_status, alert.confidence, alert.gap_status) \
        == (plain.severity, plain.review_status, plain.confidence, plain.gap_status) \
        == (2, "needs_review", 60, "minor")
    flash = episode([("RAPID_RISE", 1, False), ("FLASH_RISE", 1.5, False)])
    events = [ffw("Aibonito, PR", 0, 2)]
    (warned,) = river_rise_alerts(inputs(flash, watershed=WATERSHED), events)
    (warned_plain,) = river_rise_alerts(inputs(flash), events)
    assert (warned.severity, warned.review_status, warned.confidence) \
        == (warned_plain.severity, warned_plain.review_status, warned_plain.confidence) \
        == (4, "accepted", 75)
    # Same episode onset, so the same alert_id: validate each on its own (VAL-001 dedupes a batch).
    assert all(validate_alerts([a.model_dump()])[0].valid for a in (alert, warned))


def test_rise_in_a_huc10_without_intakes_gets_no_intake_flag():
    assert in_huc10("2101000505", "intake") == []
    chain = episode([("RAPID_RISE", 1, False)], ctx=MARGARITA)
    (margarita,) = river_rise_alerts(inputs(chain, state=row(MARGARITA), watershed=WATERSHED))
    # Sergio Cuevas is the HUC10's one placed filtration plant; it is linked, no intake is.
    assert by_watershed(margarita) == ["PLANT:PRASA:WTP0000009CDM0701"] \
        == in_huc10("2101000505", "treatment_plant")
    assert margarita.covert_flags == ["watershed_effect"]
    assert margarita.sectors_impacted == ["water"]
    assert ("Same watershed (HUC10 2101000505): no located intake shares the gauge's HUC10; "
            "1 PRASA filtration plant (Sergio Cuevas) is linked") in margarita.validation_notes

    assert in_huc10("2101000406", "intake") == in_huc10("2101000406", "treatment_plant") == []
    chain = episode([("RAPID_RISE", 1, False)], ctx=CHIQUITA)
    (chiquita,) = river_rise_alerts(inputs(chain, state=row(CHIQUITA), watershed=WATERSHED))
    assert by_watershed(chiquita) == [] and chiquita.linked_asset_ids == ["USGS_50011111"]
    assert chiquita.covert_flags == ["watershed_effect"] and chiquita.sectors_impacted == []
    assert ("Same watershed (HUC10 2101000406): no located intake or filtration plant shares "
            "the gauge's HUC10.") in chiquita.validation_notes
    for alert in (margarita, chiquita):
        assert no_flow_claim(alert.validation_notes)
        assert (alert.severity, alert.review_status) == (2, "needs_review")
    assert all(r.valid for r in validate_alerts([a.model_dump() for a in (margarita, chiquita)]))


def test_rise_with_an_unresolved_huc10_links_nothing_by_watershed():
    # The inventory writes no huc10 for a gauge outside every HUC10 polygon.
    unplaced = [{k: v for k, v in g.items() if k != "huc10"} if g.get("site_no") == SITE else g
                for g in GAUGES]
    chain = episode([("RAPID_RISE", 1, False)])
    for index in (build_watershed_index(unplaced, FACILITIES), WatershedIndex()):
        (alert,) = river_rise_alerts(inputs(chain, watershed=index))
        assert alert.covert_flags == ["watershed_effect"]
        assert by_watershed(alert) == [] and alert.sectors_impacted == []
        assert (f"Same watershed (HUC10): unresolved for USGS {SITE} (no HUC10 in the hydro "
                "feature inventory); no intake or plant is linked by watershed.") in alert.validation_notes
        assert no_flow_claim(alert.validation_notes)
        assert (alert.severity, alert.review_status) == (2, "needs_review")
    # Not loaded at all: no link and nothing said about the watershed.
    (unloaded,) = river_rise_alerts(inputs(chain))
    assert "Same watershed" not in unloaded.validation_notes
    assert unloaded.covert_flags == ["watershed_effect"] and by_watershed(unloaded) == []


def test_committed_check_clears_the_gauge_and_every_la_plata_placement():
    huc10 = "2101000507"
    placed = in_huc10(huc10, "intake") + in_huc10(huc10, "treatment_plant")
    assert BOUNDARY_STATES[0] == BOUNDARY_CLEAR
    assert CHECK is not None and CHECK.current
    assert CHECK.file.byte_sha256 == hashlib.sha256((HYDRO / BOUNDARY_CHECK_FILE).read_bytes()).hexdigest()
    assert CHECK.boundary(usgs_gauge_feature_id(SITE))["state"] == BOUNDARY_CLEAR
    assert {CHECK.boundary(f)["state"] for f in placed} == {BOUNDARY_CLEAR}
    chain = episode([("RAPID_RISE", 1, False)])
    (plain,) = river_rise_alerts(inputs(chain, watershed=WATERSHED))
    (checked,) = river_rise_alerts(inputs(chain, watershed=WATERSHED, boundary=CHECK))
    assert checked.validation_notes == plain.validation_notes + " " + check_head(CHECK) + (
        f"the gauge and all {len(placed)} linked placements are clear of every other HUC10.")
    assert same_but_notes(checked, plain) and no_flow_claim(checked.validation_notes)
    assert validate_alerts([checked.model_dump()])[0].valid

    # One linked plant: the count reads in the singular.
    chain = episode([("RAPID_RISE", 1, False)], ctx=MARGARITA)
    (one,) = river_rise_alerts(inputs(chain, state=row(MARGARITA), watershed=WATERSHED, boundary=CHECK))
    assert one.validation_notes.endswith(
        check_head(CHECK) + "the gauge and its 1 linked placement are clear of every other HUC10.")


def test_no_sentence_without_a_linked_placement_or_without_a_check():
    # Laguna Chiquita's gauge is near another HUC10 in the committed check, but nothing is
    # linked by watershed there, so the check has nothing to qualify.
    assert CHECK.boundary(usgs_gauge_feature_id(CHIQUITA.site))["state"] == "AGREES_NEAR_BOUNDARY"
    chain = episode([("RAPID_RISE", 1, False)], ctx=CHIQUITA)
    (plain,) = river_rise_alerts(inputs(chain, state=row(CHIQUITA), watershed=WATERSHED))
    (checked,) = river_rise_alerts(inputs(chain, state=row(CHIQUITA), watershed=WATERSHED, boundary=CHECK))
    assert checked == plain and "Full-resolution WBD check" not in checked.validation_notes
    # A check without the watershed index links nothing and says nothing.
    chain = episode([("RAPID_RISE", 1, False)])
    (bare,) = river_rise_alerts(inputs(chain, boundary=CHECK))
    assert bare == river_rise_alerts(inputs(chain))[0]


def test_placements_that_are_not_clear_are_named_nearest_first_and_stay_linked():
    _, facilities = WATERSHED.resolve(SITE)
    names = {f.feature_id: f.name for f in facilities}
    plant, intake = "PLANT:PRASA:WTP0000091CDM0701", "INTAKE:PRASA:WI0001386MCS0124"
    third = next(f.feature_id for f in facilities if f.feature_id not in (plant, intake))
    # CONSTRUCTED verdicts: the committed check finds every La Plata placement clear.
    rows = [
        {"feature_id": plant, "state": "AGREES_NEAR_BOUNDARY", "distance_m": 22.4,
         "nearest_other_huc10": "2101000506", "accuracy_m": None},
        {"feature_id": intake, "state": "DIFFERS_UNRESOLVED", "distance_m": 8.1,
         "nearest_other_huc10": "2101000506", "accuracy_m": 30.9},
        {"feature_id": third, "state": "SIMPLIFIED_ONLY", "distance_m": None},
    ]
    check = constructed_check(rows)
    chain = episode([("RAPID_RISE", 1, False), ("FLASH_RISE", 1.5, False)])
    events = [ffw("Aibonito, PR", 0, 2)]
    (plain,) = river_rise_alerts(inputs(chain, watershed=WATERSHED), events)
    (checked,) = river_rise_alerts(inputs(chain, watershed=WATERSHED, boundary=check), events)
    kind = {"intake": "intake", "treatment_plant": "treatment plant"}
    third_kind = kind[next(f.feature_type for f in facilities if f.feature_id == third)]
    assert checked.validation_notes == plain.validation_notes + " " + check_head(check) + (
        f"the gauge is clear of every other HUC10; 3 of {len(facilities)} linked placements are not: "
        f"{names[intake]} (intake) DIFFERS_UNRESOLVED, 8.1 m from HUC10 2101000506, coordinates ±30.9 m; "
        f"{names[plant]} (treatment plant) AGREES_NEAR_BOUNDARY, 22.4 m from HUC10 2101000506; "
        f"{names[third]} ({third_kind}) SIMPLIFIED_ONLY. "
        "Links are unchanged; where it is not clear, the check cannot confirm a shared HUC10.")
    # A flag, not a filter: links, flags, severity, confidence and review are unchanged.
    assert same_but_notes(checked, plain)
    assert {plant, intake, third} <= set(checked.linked_asset_ids)
    assert checked.covert_flags == ["watershed_effect", "intake_dependency"]
    assert (checked.severity, checked.review_status, checked.confidence) == (4, "accepted", 75)
    assert no_flow_claim(checked.validation_notes)
    assert validate_alerts([checked.model_dump()])[0].valid

    (one,) = river_rise_alerts(inputs(chain, watershed=WATERSHED, boundary=constructed_check(rows[:1])))
    assert f"; 1 of {len(facilities)} linked placements is not: {names[plant]} (treatment plant)" \
        in one.validation_notes


def test_a_gauge_that_is_not_clear_is_reported_with_its_distance_and_accuracy():
    gauge = {"feature_id": usgs_gauge_feature_id(SITE), "state": "AGREES_NEAR_BOUNDARY",
             "distance_m": 9.7, "nearest_other_huc10": "2101000506", "accuracy_m": 30.9}  # CONSTRUCTED
    check = constructed_check([gauge])
    _, facilities = WATERSHED.resolve(SITE)
    chain = episode([("RAPID_RISE", 1, False)])
    (plain,) = river_rise_alerts(inputs(chain, watershed=WATERSHED))
    (checked,) = river_rise_alerts(inputs(chain, watershed=WATERSHED, boundary=check))
    assert checked.validation_notes == plain.validation_notes + " " + check_head(check) + (
        "the gauge is AGREES_NEAR_BOUNDARY, 9.7 m from HUC10 2101000506, coordinates ±30.9 m; "
        f"all {len(facilities)} linked placements are clear. "
        "Links are unchanged; where it is not clear, the check cannot confirm a shared HUC10.")
    assert same_but_notes(checked, plain)


def test_a_stale_check_says_so_and_checks_nothing():
    near = {"feature_id": "PLANT:PRASA:WTP0000091CDM0701", "state": "AGREES_NEAR_BOUNDARY",
            "distance_m": 22.4, "nearest_other_huc10": "2101000506"}  # CONSTRUCTED
    check = constructed_check([near], current=False)
    chain = episode([("RAPID_RISE", 1, False)])
    (plain,) = river_rise_alerts(inputs(chain, watershed=WATERSHED))
    (stale,) = river_rise_alerts(inputs(chain, watershed=WATERSHED, boundary=check))
    assert stale.validation_notes == plain.validation_notes + " " + check_head(check) + (
        "stale (an input changed since it ran); the gauge and these placements are not checked.")
    assert "AGREES_NEAR_BOUNDARY" not in stale.validation_notes
    assert same_but_notes(stale, plain)
