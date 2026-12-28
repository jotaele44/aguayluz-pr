"""Who published the ``PR_PRASA_Facilities`` layer, as its public record shows.

The ArcGIS Online item ``c189dd9e74c54981afcac8f923b10f35`` belongs to the
organisation ``RdbQZfEkeO8qG89L`` (HORNE LLP), owner account ``HorneAdmin``. It was
created on 2020-05-27, is public, and its licence field is empty. Its summary reads
"PRASA facilities in PR obtained May 2020". The rows describe PRASA's facilities;
PRASA is not the publisher.

These tests keep the source registry and the documents that describe the layer in
line with that record. They do not cover the wording that
``aguayluz.hydro_inventory`` writes into ``data/hydro/`` (the receipt's open residue
and the conflict notes), which a committed-inventory test pins to the data.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from aguayluz import hydro_inventory as hi

REPO = Path(__file__).resolve().parents[1]
ITEM_ID = "c189dd9e74c54981afcac8f923b10f35"
ORG_ID = "RdbQZfEkeO8qG89L"


def _source() -> dict:
    config = json.loads((REPO / "config" / hi.SOURCES_CONFIG).read_text(encoding="utf-8"))
    return next(s for s in config["live_sources"] if s["source_key"] == "prasa_facilities")


def test_source_registry_names_the_publisher_of_the_layer() -> None:
    publisher = _source()["publisher"]

    assert publisher["organization"] == "HORNE LLP"
    assert publisher["account"] == "HorneAdmin"
    assert publisher["item_created_utc"] == "2020-05-27T04:45:46Z"
    assert publisher["access"] == "public"
    # No licence is stated on the item, and the registry says so instead of leaving it out.
    assert publisher["license"] is None
    assert "none stated" in publisher["license_note"]
    # Both fields the note cites are among the ones the record was read for.
    assert "licenseInfo" in publisher["basis"] and "accessInformation" in publisher["basis"]


def test_publisher_record_is_the_one_the_source_reads() -> None:
    source = _source()
    publisher = source["publisher"]

    assert publisher["item_id"] == ITEM_ID
    assert source["item"].endswith(f"id={ITEM_ID}")
    assert publisher["organization_id"] == ORG_ID
    assert f"/{ORG_ID}/" in source["url"]


def test_authority_still_matches_the_committed_claims() -> None:
    """``authority`` names whose facilities these are, and the claims under data/ carry it."""
    source = _source()
    claims = REPO / "data" / hi.HYDRO_DIR / "claims_prasa_facilities.jsonl"
    with claims.open(encoding="utf-8") as handle:
        header = json.loads(handle.readline())

    assert source["authority"] == header["authority"] == "PRASA"
    assert "publish" in source["authority_note"]


# Documents that describe the layer, and the statement each one made that PRASA published it.
STATEMENTS_THE_RECORD_DOES_NOT_SUPPORT = [
    ("docs/prasa_production/solicitud_inventario_instalaciones_v0.1.md", "La Autoridad publicó en ArcGIS Online"),
    ("docs/prasa_production/solicitud_inventario_instalaciones_v0.1.md", "la propia AAA publicó en 2020"),
    ("docs/HYDRO_FEATURE_INVENTORY.md", "PRASA public facility layer"),
    ("docs/HYDRO_FEATURE_INVENTORY.md", "PRASA's public"),
    ("docs/HYDRO_FEATURE_INVENTORY.md", "PRASA's 2020 layer"),
    ("docs/HYDRO_FEATURE_INVENTORY.md", "PRASA publishes no"),
    ("docs/HYDRO_FEATURE_INVENTORY.md", "PRASA publishes none"),
    ("docs/RIVER_RISE_MONITORING.md", "PRASA's 2020 layer"),
    ("docs/RIVER_RISE_MONITORING.md", "PRASA's layer"),
    ("docs/RIVER_RISE_MONITORING.md", "PRASA publishes no"),
    ("README.md", "PRASA's public facility layer"),
    ("scripts/ingest_hydro_infrastructure.py", "PRASA's public ArcGIS layer"),
    ("scripts/ingest_hydro_infrastructure.py", "PRASA publishes"),
    ("dashboard/src/pages/HydroInventoryPage.jsx", "PRASA's public layer"),
    ("docs/prasa_production/solicitud_inventario_instalaciones_v0.1.md", "La Autoridad ya publicó"),
    ("docs/HYDRO_FEATURE_INVENTORY.md", "The PRASA, GNIS, NHD, NID and NWI sources publish"),
    ("dashboard/src/components/HydroMapWorkspace.jsx", "PRASA's public May 2020 layer"),
    (".federation/gui-capabilities.json", "PRASA's public May 2020 facility layer"),
]

# The item record gives the day the item was created and that it is public now. It holds no
# sharing history, so it does not say since when the layer has been public or who made it so
# on which day. In the drafts "Art." is an article of Ley 141-2019, not the ArcGIS item.
STATEMENTS_THAT_SAY_MORE_THAN_THE_RECORD = [
    ("docs/prasa_production/solicitud_inventario_instalaciones_v0.1.md", "Online desde 2020"),
    ("docs/prasa_production/solicitud_inventario_instalaciones_v0.1.md", "la publicó el 27 de mayo de 2020"),
    ("docs/prasa_production/solicitud_inventario_instalaciones_v0.1.md", "registro del artículo"),
    ("docs/pr_iom/solicitud_aaa_inventario_equipos_v0.1.md", "Online desde 2020"),
]


def _text(path: str) -> str:
    # Statements wrap across lines in the documents; compare on single spaces.
    return re.sub(r"\s+", " ", (REPO / path).read_text(encoding="utf-8"))


@pytest.mark.parametrize(("path", "statement"), STATEMENTS_THE_RECORD_DOES_NOT_SUPPORT)
def test_documents_do_not_say_prasa_published_the_layer(path: str, statement: str) -> None:
    assert statement not in _text(path)


@pytest.mark.parametrize(("path", "statement"), STATEMENTS_THAT_SAY_MORE_THAN_THE_RECORD)
def test_drafts_say_no_more_than_the_record_about_dates(path: str, statement: str) -> None:
    assert statement not in _text(path)


def test_draft_request_states_the_creation_date_and_the_owner_account() -> None:
    text = _text("docs/prasa_production/solicitud_inventario_instalaciones_v0.1.md")

    assert 'se creó el 27 de mayo de 2020 y pertenece a la cuenta "HorneAdmin"' in text
    assert "no a la Autoridad; el registro no indica licencia" in text


@pytest.mark.parametrize(
    "path",
    [
        "docs/HYDRO_FEATURE_INVENTORY.md",
        "docs/RIVER_RISE_MONITORING.md",
        "docs/prasa_production/solicitud_inventario_instalaciones_v0.1.md",
        "docs/pr_iom/solicitud_aaa_inventario_equipos_v0.1.md",
        "README.md",
        "scripts/ingest_hydro_infrastructure.py",
        "dashboard/src/pages/HydroInventoryPage.jsx",
        "dashboard/src/components/HydroMapWorkspace.jsx",
        ".federation/gui-capabilities.json",
    ],
)
def test_documents_that_describe_the_layer_name_its_publisher(path: str) -> None:
    assert "HORNE LLP" in _text(path)
