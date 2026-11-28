"""The reference HMIS agent maps an export and pushes it through the real ingestion API."""

from __future__ import annotations

import importlib.util
import json
import os

from prana.core.rbac import Role

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _agent():
    spec = importlib.util.spec_from_file_location("prana_agent", os.path.join(ROOT, "integration-agent", "prana_agent.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_agent_sync_applies_then_deduplicates(client, factory, tmp_path, monkeypatch):
    agent = _agent()
    h = factory.hospital()
    admin = factory.user(Role.HOSPITAL_ADMIN, hospital=h)
    key = client.post(f"/api/v1/hospitals/{h.id}/integrations", headers=admin.headers,
                      json={"name": "HMIS agent", "kind": "HMIS_AGENT", "scopes": ["resources:write"]}).json()["api_key"]
    export = tmp_path / "census.csv"
    export.write_text("Ward,Sanctioned,Occupied,Blocked,UnderMaintenance\nMedical ICU,10,7,1,0\n"
                      "General Ward,50,40,,2\nMortuary,4,1,0,0\n", encoding="utf-8")
    with open(os.path.join(ROOT, "integration-agent", "agent.example.json"), encoding="utf-8") as fh:
        mapping = json.load(fh)["mapping"]
    cfg = {"api_base": "http://testserver", "allow_insecure_http": True, "export_file": str(export),
           "spool_dir": str(tmp_path / "spool"), "source": "INTEGRATION_AGENT", "mapping": mapping}

    def fake_push(cfg_, api_key, events):  # route the agent's HTTP call through the in-process API
        r = client.post("/api/v1/integrations/resource-events", headers={"X-Api-Key": api_key},
                        json={"events": events})
        assert r.status_code == 200, r.text
        return r.json()

    monkeypatch.setattr(agent, "push", fake_push)
    assert agent.sync_once(cfg, key) == 2
    items = {i["resource_code"]: i for i in
             client.get(f"/api/v1/hospitals/{h.id}/resources", headers=admin.headers).json()["items"]}
    assert items["ICU_BED"]["available"] == 2 and items["ICU_BED"]["source"] == "HMIS_AGENT"
    assert items["GENERAL_BED"]["out_of_service"] == 2
    # Re-running on an unchanged export is a no-op (deterministic event ids => DUPLICATE).
    agent.sync_once(cfg, key)
    events = client.get(f"/api/v1/hospitals/{h.id}/resource-events?status=DUPLICATE", headers=admin.headers).json()
    assert events["total"] == 2


def test_agent_refuses_plain_http(tmp_path):
    agent = _agent()
    cfg = tmp_path / "a.json"
    cfg.write_text(json.dumps({"api_base": "http://prana.example.org", "export_file": "x", "mapping": {}}))
    try:
        agent.load_config(str(cfg))
    except SystemExit as exc:
        assert "https" in str(exc)
    else:  # pragma: no cover
        raise AssertionError("plain http must be refused")
