"""src/aguayluz/hydro_watershed.py — the HUC10 index and the hashed inventory loader.

Rows are copied from ``data/hydro/`` via ``tests/fixtures/usgs_river_rise/hydro/``
(gauges 50111315 and 50043000; PRASA intakes and a plant; one unlocated SDWIS intake).
"""
from __future__ import annotations

import hashlib
import shutil
from pathlib import Path

from aguayluz import hydro_inventory as hi
from aguayluz.hydro_watershed import (
    INVENTORY_FILES,
    SOURCE_SYSTEM,
    load_watershed_index,
)

REPO = Path(__file__).resolve().parents[1]
HYDRO = REPO / "tests" / "fixtures" / "usgs_river_rise" / "hydro"


def test_inventory_file_names_match_the_inventory_module():
    assert {t: hi.FEATURES_FILE.format(t) for t in ("gauge", "intake", "treatment_plant")} == INVENTORY_FILES
    assert SOURCE_SYSTEM == "Hydro feature inventory (data/hydro)"


def test_loader_indexes_located_facilities_by_huc10_and_hashes_the_bytes_it_read():
    inputs = load_watershed_index(HYDRO)
    assert inputs is not None
    huc10, facilities = inputs.index.resolve("50111315")
    assert huc10 == "2101000403"
    assert [(f.feature_id, f.feature_type, f.name) for f in facilities] == [
        ("INTAKE:PRASA:WI0000003AAA0701", "intake", "El Guineo (Aceitunas)"),
        ("INTAKE:PRASA:WI0000981MCS1209", "intake", "Toa Vaca"),
        ("PLANT:PRASA:WTP0000004CDM0701", "treatment_plant", "Villalba (Toa Vaca)"),
    ]
    # The unlocated SDWIS intake has no HUC10 and is in no watershed.
    assert all("SDWIS" not in f.feature_id for shed in inputs.index.facilities_by_huc10.values() for f in shed)
    assert inputs.index.resolve("50043000")[0] == "2101000507"
    for feature_type, name in INVENTORY_FILES.items():
        file = inputs.files[feature_type]
        payload = (HYDRO / name).read_bytes()
        assert file.path == HYDRO / name
        assert file.byte_sha256 == hashlib.sha256(payload).hexdigest()
        assert file.payload == payload
        assert file.rows == len([line for line in payload.decode().splitlines() if line.strip()])


def test_an_unknown_site_resolves_to_nothing():
    inputs = load_watershed_index(HYDRO)
    assert inputs is not None and inputs.index.resolve("00000000") == (None, ())


def test_no_gauge_file_means_no_index(tmp_path):
    shutil.copy(HYDRO / "features_intake.jsonl", tmp_path / "features_intake.jsonl")
    assert load_watershed_index(tmp_path) is None


def test_a_missing_facility_file_counts_as_empty(tmp_path):
    shutil.copy(HYDRO / "features_gauge.jsonl", tmp_path / "features_gauge.jsonl")
    shutil.copy(HYDRO / "features_intake.jsonl", tmp_path / "features_intake.jsonl")
    inputs = load_watershed_index(tmp_path)
    assert inputs is not None
    plants = inputs.files["treatment_plant"]
    assert (plants.rows, plants.byte_sha256) == (0, hashlib.sha256(b"").hexdigest())
    assert [f.feature_type for f in inputs.index.resolve("50111315")[1]] == ["intake", "intake"]
