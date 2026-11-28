#!/usr/bin/env python3
"""Prana AI reference integration agent (outbound-only).

Runs inside a hospital's network, reads an AUTHORISED export produced by the hospital's own HMIS
(a CSV file the HMIS writes on a schedule), maps it to the Prana canonical resource schema and pushes it
to Prana over HTTPS with the hospital's scoped API key.

Design rules:
* Outbound only — Prana never connects into the hospital network or its database.
* Reads only the columns listed in the mapping file (least privilege, no patient data).
* Every push carries an Idempotency-Key and per-row event ids, so retries are safe.
* Failed batches are spooled to disk and retried with exponential backoff.

Standard library only (Python 3.9+). Usage:
    PRANA_API_KEY=prk_... python prana_agent.py --config agent.json            # run forever
    PRANA_API_KEY=prk_... python prana_agent.py --config agent.json --once     # single sync
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import logging
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

log = logging.getLogger("prana-agent")
VERSION = "1.0.0"


def _log(level: int, event: str, **fields) -> None:
    """Log ``event key=value ...`` (never use LogRecord's reserved attribute names via ``extra``)."""
    log.log(level, "%s %s", event, " ".join(f"{k}={json.dumps(v, default=str)}" for k, v in fields.items()))


def load_config(path: str) -> dict:
    cfg = json.loads(Path(path).read_text(encoding="utf-8"))
    for key in ("api_base", "export_file", "mapping"):
        if key not in cfg:
            raise SystemExit(f"config is missing '{key}'")
    if not cfg["api_base"].startswith("https://") and not cfg.get("allow_insecure_http"):
        raise SystemExit("api_base must use https:// (set allow_insecure_http only for local testing)")
    cfg.setdefault("interval_seconds", 300)
    cfg.setdefault("spool_dir", "./spool")
    cfg.setdefault("source", "INTEGRATION_AGENT")
    return cfg


def read_export(cfg: dict) -> list[dict]:
    """Map HMIS export rows to canonical events. Unknown resource codes are skipped with a warning."""
    m = cfg["mapping"]
    codes: dict[str, str] = m["resource_codes"]  # HMIS ward/equipment name -> Prana resource code
    path = Path(cfg["export_file"])
    stat = path.stat()
    observed = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc)
    events = []
    with path.open(newline="", encoding="utf-8-sig") as fh:
        for row in csv.DictReader(fh):
            local_name = (row.get(m["name_column"]) or "").strip()
            code = codes.get(local_name)
            if not code:
                _log(logging.WARNING, "unmapped_row", ward=local_name)
                continue

            def num(col_key: str, default: int = 0) -> int:
                col = m.get(col_key)
                raw = (row.get(col) or "").strip() if col else ""
                return int(raw) if raw.isdigit() else default

            total, occupied = num("total_column"), num("occupied_column")
            reserved, oos = num("reserved_column"), num("out_of_service_column")
            # Deterministic event id: same export content => same id => Prana deduplicates.
            digest = hashlib.sha256(f"{code}|{total}|{occupied}|{reserved}|{oos}|{observed.isoformat()}".encode())
            events.append({
                "event_id": f"agent-{digest.hexdigest()[:32]}", "resource_type": code, "total_capacity": total,
                "occupied": occupied, "reserved": reserved, "out_of_service": oos, "source": cfg["source"],
                "updated_at": observed.isoformat(),
            })
    return events


def push(cfg: dict, api_key: str, events: list[dict]) -> dict:
    body = json.dumps({"events": events}).encode()
    idem = hashlib.sha256(body).hexdigest()[:40]
    req = urllib.request.Request(
        cfg["api_base"].rstrip("/") + "/api/v1/integrations/resource-events", data=body, method="POST",
        headers={"Content-Type": "application/json", "X-Api-Key": api_key, "Idempotency-Key": idem,
                 "User-Agent": f"prana-agent/{VERSION}"})
    with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 (https enforced in load_config)
        return json.loads(resp.read().decode())


def spool(cfg: dict, events: list[dict]) -> None:
    d = Path(cfg["spool_dir"])
    d.mkdir(parents=True, exist_ok=True)
    (d / f"{int(time.time() * 1000)}.json").write_text(json.dumps(events), encoding="utf-8")


def drain_spool(cfg: dict, api_key: str) -> None:
    d = Path(cfg["spool_dir"])
    if not d.exists():
        return
    for f in sorted(d.glob("*.json")):
        try:
            push(cfg, api_key, json.loads(f.read_text(encoding="utf-8")))
            f.unlink()
            _log(logging.INFO, "spool_flushed", **{"file": f.name})
        except (urllib.error.URLError, OSError) as exc:
            _log(logging.WARNING, "spool_retry_later", **{"file": f.name, "error": str(exc)})
            return


def sync_once(cfg: dict, api_key: str) -> int:
    drain_spool(cfg, api_key)
    events = read_export(cfg)
    if not events:
        _log(logging.WARNING, "no_events")
        return 0
    delay = 2
    for attempt in range(5):
        try:
            result = push(cfg, api_key, events)
            _log(logging.INFO, "pushed", **{"summary": result.get("summary")})
            rejected = [r for r in result.get("results", []) if r.get("result") == "REJECTED"]
            for r in rejected:
                _log(logging.ERROR, "rejected", **{"event_id": r.get("event_id"), "error": r.get("error")})
            return len(events) - len(rejected)
        except urllib.error.HTTPError as exc:
            if exc.code in (400, 401, 403, 409, 422):  # not retryable: configuration or data problem
                _log(logging.ERROR, "push_failed", **{"status": exc.code, "body": exc.read().decode()[:500]})
                return 0
            _log(logging.WARNING, "push_retry", **{"status": exc.code, "attempt": attempt + 1})
        except (urllib.error.URLError, OSError) as exc:
            _log(logging.WARNING, "push_retry", **{"error": str(exc), "attempt": attempt + 1})
        time.sleep(delay)
        delay = min(delay * 2, 60)
    spool(cfg, events)
    return 0


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="Prana AI HMIS integration agent")
    p.add_argument("--config", required=True)
    p.add_argument("--once", action="store_true")
    a = p.parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if os.environ.get("AGENT_DEBUG") else logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s")
    api_key = os.environ.get("PRANA_API_KEY", "")
    if not api_key.startswith("prk_"):
        raise SystemExit("PRANA_API_KEY must be set to the hospital's integration key")
    cfg = load_config(a.config)
    while True:
        sync_once(cfg, api_key)
        if a.once:
            return
        time.sleep(cfg["interval_seconds"])


if __name__ == "__main__":
    main(sys.argv[1:])
