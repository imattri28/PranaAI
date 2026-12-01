"""Real-hospital directory: one listing per facility (duplicates merged, traceable) and verified corrections from
official sources (curated_jk.py) applied on import, with provenance."""

from __future__ import annotations

import json

import pytest
from sqlalchemy import func, select

from prana.directory import service as directory
from prana.directory.curated_jk import CURATED, Curated, Fact
from prana.directory.models import DirectoryFacility
from prana.geo.models import District

SRC = "https://example.gov.in/public-utility-category/hospitals/"
OSM_NAME = "Shri Mata Vaishno Devi Naraina Superspeciality Hospital"
OFFICIAL_NAME = "Shri Mata Vaishno Devi Narayana Superspeciality Hospital"


def _square(lat, lon, d):
    return {"type": "Polygon", "coordinates": [[[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d],
                                                [lon - d, lat + d], [lon - d, lat - d]]]}


def _ring(lat, lon, d):
    return {"type": "LineString", "coordinates": _square(lat, lon, d)["coordinates"][0]}


def _point(lat, lon):
    return {"type": "Point", "coordinates": [lon, lat]}


def _feature(fid, geometry, **props):
    return {"type": "Feature", "id": fid, "geometry": geometry, "properties": {"amenity": "hospital", **props}}


def _write_seq(path, features):
    with open(path, "w", encoding="utf-8") as f:
        for feat in features:
            f.write("\x1e" + json.dumps(feat) + "\n")


@pytest.fixture
def osm(tmp_path):
    districts, hospitals = tmp_path / "d.geojsonseq", tmp_path / "h.geojsonseq"
    _write_seq(districts, [
        {"type": "Feature", "id": "a1", "geometry": _square(32.73, 74.86, 0.3),
         "properties": {"name": "Jammu district", "admin_level": "5", "boundary": "administrative"}},
        # OSM spells the district "Bandipore"; the same-named tehsil is much smaller.
        {"type": "Feature", "id": "a3", "geometry": _square(34.42, 74.64, 0.2),
         "properties": {"name": "Bandipore", "admin_level": "5", "boundary": "administrative"}},
        {"type": "Feature", "id": "a5", "geometry": _square(34.42, 74.64, 0.02),
         "properties": {"name": "Bandipora", "admin_level": "6", "boundary": "administrative"}},
    ])
    _write_seq(hospitals, [
        # osmium exports a closed way twice: as a line (w10) and as an area (a20 = 2 x 10).
        _feature("w10", _ring(32.9465, 74.9465, 0.001), name=OSM_NAME),
        _feature("a20", _square(32.9465, 74.9465, 0.001), name=OSM_NAME),
        # The same hospital as a point and a building outline ~45 m apart.
        _feature("n11", _point(32.70, 74.80), name="City Hospital", phone="+91 191 2500000"),
        _feature("w12", _square(32.7003, 74.8003, 0.0002), name="City Hospital"),
        _feature("n19", _point(32.72, 74.80), name="City Hospital"),  # 2 km away: another hospital
        _feature("n13", _point(32.65, 74.85), name="District Hospital Test", phone="102"),  # 102 is the ambulance
        _feature("n14", _point(32.66, 74.85), name="Sub District Hospital Test", **{"contact:phone": "1954220800"}),
        _feature("n15", _point(32.67, 74.85), name="Casualty"),  # part of a hospital, not a facility
        _feature("n16", _point(32.68, 74.85), name="Ayush Centre (Under Construction)"),
        _feature("n17", _point(34.55, 74.75), name="Government Hospital Gurez Test"),  # Bandipora, outside the tehsil
        _feature("a61", _square(32.565, 75.03, 0.003),  # relation 30 (61 = 2 x 30 + 1)
                 amenity="university", healthcare="hospital", name="All India Institute of Medical Sciences, Jammu"),
        _feature("n18", _point(32.75, 74.85), name="Bone and Joint Hospital"),
        _feature("n20", _point(32.758, 74.85), name="Government Bone & Joint Hospital"),  # same hospital, misplaced
    ])
    return str(hospitals), str(districts)


ENTRIES = (
    Curated(key="narayana-test", osm=("w10",), name=Fact(OFFICIAL_NAME, SRC, "OSM spells it Naraina"),
            ownership=Fact("TRUST", SRC), phone=Fact("1800 309 0309", SRC, "group-wide line"),
            website=Fact("https://www.narayanahealth.org", SRC)),
    Curated(key="bone-joint-test", osm=("n18", "n20"), name=Fact("Government Bone & Joint Hospital", SRC)),
    Curated(key="not-open-test", osm=("n13",), hide=Fact("Not yet open to patients.", SRC)),
    Curated(key="sdh-test", osm=("n14",), clear=(("phone", "Not in any official source."),)),
    Curated(key="new-dh-test", name=Fact("District Hospital Example", SRC),
            facility_type=Fact("DISTRICT_HOSPITAL", SRC), location=Fact((32.80, 74.90), SRC), district="JK-JMU"),
    Curated(key="gone-test", osm=("n999",), name=Fact("Gone Hospital", SRC)),
)


def _row(db, ref) -> DirectoryFacility:
    db.expire_all()
    return db.execute(select(DirectoryFacility).where(DirectoryFacility.source_ref == ref)).scalar_one()


def _active(db) -> int:
    return db.execute(select(func.count()).select_from(DirectoryFacility)
                      .where(DirectoryFacility.is_active.is_(True))).scalar_one()


# ------------------------------------------------------------------ pure helpers
def test_osmium_area_ids_map_to_the_osm_element():
    assert directory.canonical_ref("a20") == "w10"
    assert directory.canonical_ref("a61") == "r30"
    assert directory.canonical_ref("n5") == "n5" and directory.canonical_ref("w7") == "w7"


def test_mapped_phones_are_cleaned_never_invented():
    assert directory.clean_phone("102") is None  # ambulance service code, not the facility
    assert directory.clean_phone("255238") is None  # no STD code: cannot be dialled
    assert directory.clean_phone("1954220800") == "01954220800"  # STD landline missing its trunk 0
    assert directory.clean_phone("1800 889 8984") == "1800 889 8984"  # toll-free stays as is
    assert directory.clean_phone("9419134586") == "9419134586"  # mobile
    assert directory.clean_phone("+91 191 2584290; 0191 2584291") == "+91 191 2584290"


def test_curated_dataset_is_valid_and_every_value_has_a_source():
    directory.validate_curated(CURATED)
    for c in CURATED:
        for name in (*Curated.FIELDS, "location", "hide"):
            fact = getattr(c, name)
            assert fact is None or fact.source.startswith("https://"), (c.key, name)
        assert c.verified_on, c.key
    narayana = next(c for c in CURATED if c.key == "smvd-narayana-katra")
    assert narayana.name.value == OFFICIAL_NAME and narayana.osm == ("w895648332",)


@pytest.mark.parametrize("bad", [
    Curated(key="no-source", osm=("n1",), phone=Fact("0191-2584290", "")),
    Curated(key="bad-type", osm=("n1",), facility_type=Fact("TEMPLE", SRC)),
    Curated(key="bad-owner", osm=("n1",), ownership=Fact("STATE", SRC)),
    Curated(key="no-place", name=Fact("Somewhere Hospital", SRC)),  # no OSM element and no verified location
    Curated(key="bad-ref", osm=("a20",)),  # osmium area id, not an OSM element
])
def test_invalid_curated_entries_are_rejected(bad):
    with pytest.raises(ValueError):
        directory.validate_curated([bad])


# ------------------------------------------------------------------ dedupe
def test_import_lists_each_facility_once_and_stays_traceable(db, osm):
    r = directory.import_osm(db, *osm)
    # w10/a20 are one element; w12 is merged into n11; Casualty and the unfinished centre are not facilities.
    assert (r.imported, r.merged, r.skipped_other, r.skipped_outside, r.skipped_unnamed) == (10, 1, 2, 0, 0)
    assert _row(db, "w10").name == OSM_NAME and _row(db, "w10").osm_refs == ["w10"]
    keeper, dup = _row(db, "n11"), _row(db, "w12")
    assert keeper.is_active and not dup.is_active and dup.merged_into_id == keeper.id
    assert keeper.osm_refs == ["n11", "w12"] and keeper.phone == "+91 191 2500000"
    assert _row(db, "n19").is_active  # same name, 2 km away: a different hospital
    assert _row(db, "r30").name == "All India Institute of Medical Sciences, Jammu"  # relation via its area id
    assert _row(db, "n13").phone is None and _row(db, "n14").phone == "01954220800"
    bandipora = db.execute(select(District).where(District.code == "JK-BDP")).scalar_one()
    assert _row(db, "n17").district_id == bandipora.id  # "Bandipore" matched, not just the tehsil
    names = [x["name"] for x in directory.nearby(db, 32.70, 74.80, 1)]
    assert names == ["City Hospital"]

    ids = {d.source_ref: d.id for d in db.execute(select(DirectoryFacility)).scalars()}
    active = _active(db)
    r2 = directory.import_osm(db, *osm)
    assert r2.imported == 0 and r2.updated == 10 and _active(db) == active
    assert {d.source_ref: d.id for d in db.execute(select(DirectoryFacility)).scalars()} == ids


def test_rows_from_older_imports_keyed_by_area_id_are_retired(db, osm):
    jammu = db.execute(select(District).where(District.code == "JK-JMU")).scalar_one()

    def old(ref):
        d = DirectoryFacility(source="OSM", source_ref=ref, name="old", facility_type="HOSPITAL", tags={},
                              district_id=jammu.id, location=func.ST_SetSRID(func.ST_MakePoint(74.9, 32.9), 4326))
        db.add(d)
        return d

    way, area, rel = old("w10"), old("a20"), old("a61")
    db.commit()
    way_id, area_id, rel_id = way.id, area.id, rel.id
    directory.import_osm(db, *osm)
    assert _row(db, "w10").id == way_id and _row(db, "w10").is_active
    retired = _row(db, "a20")
    assert retired.id == area_id and not retired.is_active and retired.merged_into_id == way_id
    assert _row(db, "r30").id == rel_id  # only the area existed: renamed in place, the listing id is kept


# ------------------------------------------------------------------ curated corrections
def test_curated_corrections_apply_with_provenance(client, db, osm):
    r = directory.import_osm(db, *osm, curated=ENTRIES)
    assert (r.curated, r.curated_added, r.curated_hidden, r.curated_missing) == (4, 1, 1, ["gone-test"])

    narayana = _row(db, "w10")
    assert narayana.name == OFFICIAL_NAME and narayana.tags["name"] == OSM_NAME  # OSM spelling kept for audit
    near = [x for x in directory.nearby(db, 32.9917, 74.9319, 10) if "Vaishno" in x["name"]]
    assert len(near) == 1
    item = near[0]
    assert item["ownership"] == "TRUST" and item["phone"] == "1800 309 0309"
    assert item["source"] == "OpenStreetMap" and item["attribution"] == directory.ATTRIBUTION
    assert item["verified"]["fields"] == ["name", "ownership", "phone", "website"]
    assert item["verified"]["sources"] == [{"url": SRC, "fields": ["name", "ownership", "phone", "website"]}]
    assert "availability" not in item and "resources" not in item

    body = client.get(f"/api/v1/directory/{narayana.id}").json()
    assert body["name"] == OFFICIAL_NAME and body["osm_refs"] == ["w10"]
    assert body["verified"]["verified_on"] and body["verified"]["dataset"]
    assert narayana.curation["fields"]["name"]["note"] == "OSM spells it Naraina"

    # An explicit merge the importer cannot infer (different names, 900 m apart).
    keeper, dup = _row(db, "n18"), _row(db, "n20")
    assert keeper.name == "Government Bone & Joint Hospital" and keeper.osm_refs == ["n18", "n20"]
    assert not dup.is_active and dup.merged_into_id == keeper.id

    hidden = _row(db, "n13")
    assert not hidden.is_active and hidden.curation["hidden"]["reason"] == "Not yet open to patients."
    assert client.get(f"/api/v1/directory/{hidden.id}").status_code == 404
    assert all(x["id"] != hidden.id for x in directory.nearby(db, 32.65, 74.85, 5))

    sdh = client.get(f"/api/v1/directory/{_row(db, 'n14').id}").json()
    assert sdh["phone"] is None and sdh["verified"]["removed"] == ["phone"]

    new = _row(db, "c:new-dh-test")
    assert new.source == "CURATED" and new.facility_type == "DISTRICT_HOSPITAL" and new.osm_refs == []
    listed = next(x for x in directory.nearby(db, 32.80, 74.90, 1) if x["id"] == new.id)
    assert listed["source"] == "Official sources" and listed["attribution"] == directory.CURATED_ATTRIBUTION
    assert client.get("/api/v1/directory/stats").json()["verified_from_official_sources"] >= 4


def test_curation_is_reapplied_on_every_import_and_removed_cleanly(db, osm):
    directory.import_osm(db, *osm, curated=ENTRIES)
    active = _active(db)
    r = directory.import_osm(db, *osm, curated=ENTRIES)
    assert r.imported == 0 and r.curated_added == 0 and _active(db) == active
    assert _row(db, "w10").name == OFFICIAL_NAME

    directory.import_osm(db, *osm)  # OpenStreetMap data only
    assert _row(db, "w10").name == OSM_NAME and _row(db, "w10").curation is None
    assert _row(db, "n13").is_active and _row(db, "n20").is_active and _row(db, "n20").merged_into_id is None
    assert not _row(db, "c:new-dh-test").is_active
