"""Record the symptom model's real output for each synthetic intake: ``python -m prana.demo.record``.

Run once (inside the backend container, with the local model up). The seeder replays these recordings so that demo
requests carry genuine model output without needing the model at seed time (CI has no model).
"""

from __future__ import annotations

import json
import sys
from datetime import UTC, datetime
from pathlib import Path

from ..triage import engines
from .intake_corpus import INTAKES

OUT = Path(__file__).with_name("recorded_intakes.json")


def main() -> None:
    eng = engines.engine()
    if eng.provider == "rules":
        sys.exit("error: no symptom model configured (set TRIAGE_MODEL_PROVIDER and OLLAMA_URL or GEMINI_API_KEY)")
    items: dict[str, dict] = {}
    for it in INTAKES:
        text = f"{it['text']}\n{it['translation']}" if it.get("translation") else it["text"]
        prompt = engines.build_prompt(text, duration=it.get("duration"), severity=it.get("severity"),
                                      age=it.get("age"), history=it.get("history"))
        r = eng.extract(prompt)
        print(f"{it['id']:<22} {r.status:<14} {r.latency_ms} ms  {r.data.get('urgency', '-'):<9} "
              f"{r.data.get('need_code') or '-'}")
        items[it["id"]] = {"status": r.status, "latency_ms": r.latency_ms, "data": r.data}
    OUT.write_text(json.dumps({"provider": eng.provider, "model": eng.model,
                               "recorded_at": datetime.now(UTC).isoformat(timespec="seconds"),
                               "items": items}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
