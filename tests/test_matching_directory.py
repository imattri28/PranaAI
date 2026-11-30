"""Emergency searches over listed (real, not connected) hospitals: no single-specialty places, and always a higher
centre. No database needed: the directory query and road routing are replaced with fakes."""

from types import SimpleNamespace

from prana.matching import service


def _row(name, ftype, km):
    return {"name": name, "facility_type": ftype, "emergency": None, "location": {"lat": 32.7 + km / 100, "lon": 74.8}}


def _run(monkeypatch, rows, urgency):
    monkeypatch.setattr(service.directory, "nearby", lambda db, lat, lon, radius: [dict(r) for r in rows])
    monkeypatch.setattr(service.routing, "table", lambda origin, points: [
        SimpleNamespace(distance_km=(p[0] - 32.7) * 100, minutes=(p[0] - 32.7) * 200, source="road") for p in points])
    return service._directory(None, SimpleNamespace(lat=32.7, lon=74.8, radius_km=100), urgency)


def test_emergency_skips_eye_dental_and_traditional_medicine(monkeypatch):
    rows = [_row("Rotary Eye and ENT Hospital", "HOSPITAL", 1), _row("Government Dental College", "HOSPITAL", 2),
            _row("Unani Hospital", "HOSPITAL", 3), _row("Bone and Joint Hospital", "HOSPITAL", 4),
            _row("Sub District Hospital", "SUB_DISTRICT_HOSPITAL", 5)]
    names = [r["name"] for r in _run(monkeypatch, rows, "EMERGENCY")]
    assert names == ["Bone and Joint Hospital", "Sub District Hospital"]
    assert len(_run(monkeypatch, rows, "ROUTINE")) == 5  # a routine search still lists them all


def test_emergency_always_includes_a_higher_centre(monkeypatch):
    rows = [_row(f"Hospital {i}", "HOSPITAL", i) for i in range(1, 12)] + [
        _row("All India Institute of Medical Sciences, Jammu", "MEDICAL_COLLEGE", 20)]
    out = _run(monkeypatch, rows, "EMERGENCY")
    assert len(out) == service.DIRECTORY_LIMIT
    assert out[-1]["name"].startswith("All India Institute")
    assert "All India" not in " ".join(r["name"] for r in _run(monkeypatch, rows, "URGENT"))
