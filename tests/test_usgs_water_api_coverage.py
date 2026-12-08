"""Focused contracts for modern USGS Water Data API category coverage."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parent.parent


def load_script(name: str):
    path = REPO / "scripts" / name
    spec = importlib.util.spec_from_file_location(name.removesuffix(".py"), path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_api_key_is_header_only(monkeypatch):
    from aguayluz.usgs_water_api import api_headers, source_receipt

    monkeypatch.setenv("USGS_API_KEY", "secret-value")
    assert api_headers() == {"X-Api-Key": "secret-value"}
    receipt = source_receipt(
        category="continuous_values",
        source_url="https://example.test",
        rows_written=1,
        skipped={},
        live=True,
    )
    serialized = json.dumps(receipt)
    assert "secret-value" not in serialized
    assert receipt["api_key_present"] is True
    assert receipt["credential_material_persisted"] is False


def test_continuous_parser_isolates_timestamp_and_provisional_state():
    module = load_script("ingest_usgs_continuous.py")
    documents = [
        {
            "features": [
                {
                    "properties": {
                        "monitoring_location_id": "USGS-50059000",
                        "parameter_code": "00060",
                        "value": "12.5",
                        "unit_of_measure": "ft3/s",
                        "time": "2026-08-03T12:15:00-04:00",
                        "approvals_status": ["Working"],
                    }
                },
                {
                    "properties": {
                        "monitoring_location_id": "USGS-50059000",
                        "parameter_code": "00060",
                        "value": "13.0",
                        "unit_of_measure": "ft3/s",
                        "time": "2026-08-03T12:30:00-04:00",
                        "approvals_status": ["Approved"],
                    }
                },
            ]
        }
    ]
    rows, skipped = module.rows_from_documents(documents)
    assert len(rows) == 2
    assert rows[0]["reading_id"] != rows[1]["reading_id"]
    assert rows[0]["provisional"] is True
    assert rows[1]["provisional"] is False
    assert skipped == {
        "unsupported_parameter": 0,
        "missing_value": 0,
        "missing_identity": 0,
    }


@pytest.mark.parametrize(
    ("approval_props", "provisional"),
    [
        ({"approval_status": "Approved"}, False),
        ({"approval_status": "Provisional"}, True),
        ({"approvals_status": ["Approved"]}, False),
        ({}, True),
    ],
    ids=["live-approved", "live-provisional", "legacy-list-approved", "missing-fails-closed"],
)
def test_continuous_provisional_flag_reads_the_live_approval_status_field(
    approval_props, provisional
):
    """The live OGC API sends ``approval_status`` as a string, not an ``approvals_status``
    list. Reading only the old key marked every reading provisional, approved ones too
    (jotaele44/aguayluz-pr#466)."""
    module = load_script("ingest_usgs_continuous.py")
    feature = {
        "properties": {
            "monitoring_location_id": "USGS-50043000",
            "parameter_code": "00065",
            "value": "5.12",
            "unit_of_measure": "ft",
            "time": "2022-09-17T12:00:00+00:00",
            **approval_props,
        }
    }
    rows, _ = module.rows_from_documents([{"features": [feature]}])
    assert len(rows) == 1
    assert rows[0]["provisional"] is provisional
    assert rows[0]["confidence"] == (75 if provisional else 80)


def _continuous_feature(site: str, parameter_code: str, value: str, unit: str) -> dict:
    return {
        "properties": {
            "monitoring_location_id": f"USGS-{site}",
            "parameter_code": parameter_code,
            "value": value,
            "unit_of_measure": unit,
            "time": "2026-11-08T14:15:00+00:00",
            "approvals_status": ["Working"],
        }
    }


def test_continuous_groundwater_readings_bind_to_the_well_asset_not_a_stream_id():
    """72019 is depth to water in a well. Wells are USGSGW_ assets; no USGS_<well> row
    exists, so a reading keyed USGS_<well> pointed at nothing (verified against the five
    south-coast PRDNER wells: none has a USGS_ asset). Surface water must stay USGS_."""
    module = load_script("ingest_usgs_continuous.py")
    documents = [
        {
            "features": [
                _continuous_feature("175947066130601", "72019", "29.77", "ft"),
                _continuous_feature("50059000", "00060", "12.5", "ft3/s"),
            ]
        }
    ]
    rows, skipped = module.rows_from_documents(documents)
    by_param = {row["parameter_code"]: row for row in rows}
    assert by_param["72019"]["asset_id"] == "USGSGW_175947066130601"
    assert by_param["72019"]["site_no"] == "175947066130601"
    assert by_param["72019"]["metric"] == "groundwater_level"
    assert by_param["00060"]["asset_id"] == "USGS_50059000"
    assert skipped["unsupported_parameter"] == 0


def test_asset_prefix_follows_the_measured_quantity():
    from aguayluz.usgs_water_api import asset_prefix_for_parameter, reading_row

    assert asset_prefix_for_parameter("72019") == "USGSGW_"
    assert asset_prefix_for_parameter(" 62610 ") == "USGSGW_"  # level above datum: still a well
    for surface in ("00060", "00065", "62615", "00054", "99999", "", None):
        assert asset_prefix_for_parameter(surface) == "USGS_"
    # The reading id must not depend on the prefix: re-running after this fix replaces
    # rows in place instead of forking every well reading into a second id.
    kwargs = dict(
        site="175947066130601", parameter_code="72019", value=29.77, unit="ft",
        observed_at="2026-11-08T14:15:00+00:00", source_ref="t", provisional=True,
        id_namespace="usgscv",
    )
    old = reading_row(**kwargs)
    new = reading_row(**kwargs, asset_prefix="USGSGW_")
    assert old["reading_id"] == new["reading_id"]
    assert old["asset_id"] == "USGS_175947066130601" and new["asset_id"] == "USGSGW_175947066130601"


def test_metadata_parser_preserves_thresholds_and_publication_gap(monkeypatch):
    module = load_script("ingest_usgs_time_series_metadata.py")
    documents = [
        {
            "features": [
                {
                    "id": "series-1",
                    "properties": {
                        "monitoring_location_id": "USGS-50059000",
                        "parameter_code": "00060",
                        "parameter_name": "Discharge",
                        "unit_of_measure": "ft3/s",
                        "begin": "2000-01-01T00:00:00",
                        "end": "2026-08-01T00:00:00",
                        "thresholds": [{"name": "action", "value": 50}],
                        "data_gap_interval": "P2D",
                    },
                }
            ]
        }
    ]
    rows = module.metadata_rows(documents, stale_days=7)
    assert rows[0]["operational_thresholds"][0]["name"] == "action"
    assert rows[0]["freshness_status"] == "publication_gap"


def test_field_measurements_flag_nonstatic_and_keep_negative_values():
    module = load_script("ingest_usgs_field_measurements.py")
    documents = [
        {
            "features": [
                {
                    "properties": {
                        "monitoring_location_id": "USGS-180046067053700",
                        "parameter_code": "72019",
                        "value": "-1.5",
                        "unit_of_measure": "ft",
                        "year": 2026,
                        "month": 1,
                        "day": 2,
                        "qualifier": ["Flowing"],
                    }
                }
            ]
        }
    ]
    rows, assets, skipped = module.rows_from_documents(documents)
    assert assets[0]["asset_id"] == "USGSFM_180046067053700"
    assert rows[0]["value"] == -1.5
    assert rows[0]["review_status"] == "needs_review"
    assert skipped["nonstatic_qualifier"] == 1


def test_peak_qualifiers_participate_in_identity():
    module = load_script("ingest_usgs_peaks.py")
    base = {
        "monitoring_location_id": "USGS-50029000",
        "peak_date": "2017-09-20",
        "peak_discharge": "284000",
        "peak_gage_height": "30.0",
    }
    documents = [
        {
            "features": [
                {"properties": {**base, "peak_discharge_qualifiers": ["A"]}},
                {"properties": {**base, "peak_discharge_qualifiers": ["B"]}},
            ]
        }
    ]
    rows, _ = module.rows_from_documents(documents)
    discharge_ids = [row["reading_id"] for row in rows if row["parameter_code"] == "00060"]
    assert len(discharge_ids) == 2
    assert len(set(discharge_ids)) == 2


def test_water_quality_assets_are_stable_and_owned():
    module = load_script("ingest_usgs_water_quality.py")
    rows = [{
        "MonitoringLocationIdentifier": "USGS-50059000",
        "MonitoringLocationName": "Rio Test",
        "LatitudeMeasure": "18.1",
        "LongitudeMeasure": "-66.5",
        "OrganizationIdentifier": "USGS-PR",
    }]
    assets = module.asset_rows(rows)
    assert assets[0]["asset_id"] == "USGSWQ_50059000"
    assert assets[0]["geometry_type"] == "point"


def test_water_quality_nondetect_is_preserved_not_zero():
    module = load_script("ingest_usgs_water_quality.py")
    source = [
        {
            "MonitoringLocationIdentifier": "USGS-50059000",
            "ActivityStartDate": "2026-01-02",
            "CharacteristicName": "Lead",
            "ResultMeasureValue": "",
            "ResultDetectionConditionText": "Not Detected",
            "ResultMeasure/MeasureUnitCode": "ug/L",
            "OrganizationIdentifier": "USGS-PR",
            "ActivityIdentifier": "A1",
            "ResultIdentifier": "R1",
        }
    ]
    readings, censored, skipped = module.result_rows(source)
    assert readings == []
    assert len(censored) == 1
    assert censored[0]["detection_condition"] == "Not Detected"
    assert censored[0]["reported_value"] is None
    assert skipped["nondetect"] == 1


def test_rtfi_state_lookup_requires_authoritative_integer_id():
    module = load_script("ingest_usgs_rtfi.py")
    assert module.state_id_from_count(
        {
            "state_id": 72,
            "state_name": "Puerto Rico",
            "state_abbreviation": "PR",
            "reference_point_count": 0,
        }
    ) == 72
    with pytest.raises(ValueError):
        module.state_id_from_count({"state_id": "PR", "state_abbreviation": "PR"})
    with pytest.raises(ValueError):
        module.state_id_from_count({"state_id": 72, "state_abbreviation": "TX"})


def test_rtfi_only_creates_declared_nwis_edges():
    module = load_script("ingest_usgs_rtfi.py")
    document = [
        {"id": 1, "name": "Road", "nwis_id": "USGS-50059000", "active": True},
        {"id": 2, "name": "Building", "active": True},
    ]
    locations, edges = module.parse(document)
    assert len(locations) == 2
    assert len(edges) == 1
    assert edges[0]["authoritative_association"] is True
    assert edges[0]["from_id"] == "USGS_50059000"


def test_rtfi_preserves_current_api_coordinates_and_flood_fields():
    module = load_script("ingest_usgs_rtfi.py")
    document = [
        {
            "id": 7,
            "site_name": "USGS Example Gage",
            "rp_name": "Bridge deck",
            "description": "Surveyed bridge reference point",
            "state_id": 72,
            "county_id": 1,
            "latitude": 18.1234,
            "longitude": -66.4321,
            "nwis_id": "USGS-50059000",
            "nws_id": "EXMPL",
            "rp_elevation": 12.5,
            "unit": "ft",
            "gage_height": 10.25,
            "is_flooding": False,
            "active": True,
            "plot_param": "00065",
            "plot_series_id": "series-1",
        }
    ]
    locations, _ = module.parse(
        document,
        source_ref="https://api.waterdata.usgs.gov/rtfi-api/referencepoints/state/72",
    )
    row = locations[0]
    assert row["name"] == "Bridge deck"
    assert row["site_name"] == "USGS Example Gage"
    assert row["lat"] == 18.1234
    assert row["lon"] == -66.4321
    assert row["elevation"] == 12.5
    assert row["elevation_unit"] == "ft"
    assert row["gage_height"] == 10.25
    assert row["is_flooding"] is False
    assert row["plot_param"] == "00065"
    assert row["plot_series_id"] == "series-1"
    assert row["source_ref"].endswith("/state/72")


def test_nims_image_listing_performs_no_visual_inference():
    module = load_script("ingest_usgs_nims.py")
    camera = {
        "camera_id": "PR_TEST",
        "site_no": "50059000",
        "overlay_dir": "https://example.test/images/",
    }
    rows = module.image_rows(
        camera,
        [{"filename": "image.jpg", "timestamp": "2026-08-03T10:00:00Z", "fs": 123}],
    )
    assert rows[0]["image_url"].endswith("image.jpg")
    assert rows[0]["visual_inference_performed"] is False


def test_statistics_never_replace_local_percentiles():
    module = load_script("ingest_usgs_statistics.py")
    document = {
        "items": [
            {
                "monitoring_location_id": "USGS-50059000",
                "parameter_code": "00060",
                "computation_type": "percentile",
                "normal_type": "DOY",
                "start_date": "08-03",
                "end_date": "08-03",
                "value": "12.5",
            }
        ]
    }
    rows = module.normalize(document, "observationNormals")
    assert rows[0]["local_percentile_replaced"] is False
    assert rows[0]["cross_validation_status"] == "pending"


def test_coverage_matrix_is_complete_and_non_strict_valid():
    module = load_script("validate_usgs_api_coverage.py")
    document = json.loads(
        (REPO / "config" / "usgs_water_api_coverage.json").read_text(encoding="utf-8")
    )
    assert {item["id"] for item in document["categories"]} == module.EXPECTED_IDS
    assert module.validate_document(document, REPO) == []


@pytest.mark.parametrize("cadence", ["fast", "daily", "weekly", "all"])
def test_coverage_gate_is_scheduled_before_derived_layers(cadence):
    refresh = load_script("refresh.py")
    scripts = [step[1][0] for step in refresh.PLANS[cadence]]
    assert "scripts/validate_usgs_api_coverage.py" in scripts
    assert scripts.index("scripts/validate_usgs_api_coverage.py") < scripts.index(
        "scripts/build_water_power_crosswalk.py"
    )
