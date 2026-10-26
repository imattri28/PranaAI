"""Prana AI — ER waiting-room crowd estimator (spec §9.6).

Fallback chain, each step wrapped in try/except (R-02):
  1. YOLOv8n person detection (CPU, lazy-loaded once, skipped when ENABLE_YOLO=false)
  2. OpenCV HOG person detector
  3. Deterministic seeded heuristic around the hospital's baseline crowd

Never opens a camera device (R-03): the browser supplies base64 JPEG frames.
"""
from __future__ import annotations

import hashlib
import logging
import os
import random
import time
from pathlib import Path

import hospital_data as hd

logger = logging.getLogger("prana.vision")

_yolo_model = None
_yolo_tried = False


def _cv2():
    try:
        import cv2
        return cv2
    except Exception as exc:
        logger.warning("vision | cv2_unavailable | reason=%s", exc)
        return None


def _yolo_enabled() -> bool:
    return os.getenv("ENABLE_YOLO", "true").strip().lower() not in ("false", "0", "no")


def _load_yolo():
    """Lazy one-time YOLOv8n load; any failure (no torch, no weights, offline) sticks."""
    global _yolo_model, _yolo_tried
    if _yolo_tried:
        return _yolo_model
    _yolo_tried = True
    if not _yolo_enabled():
        return None
    try:
        from ultralytics import YOLO
        _yolo_model = YOLO("yolov8n.pt")  # weights pre-baked at image build (R-07)
        logger.info("vision | yolo_loaded")
    except Exception as exc:
        logger.warning("vision | yolo_unavailable | reason=%s", exc)
        _yolo_model = None
    return _yolo_model


def method_hint() -> str:
    """Cheap capability probe for /api/health — runs no inference."""
    if _yolo_enabled() and any(Path(p).exists() for p in ("yolov8n.pt", Path(__file__).with_name("yolov8n.pt"))):
        try:
            import ultralytics  # noqa: F401
            return "yolov8n"
        except Exception:
            pass
    return "hog" if _cv2() is not None else "heuristic"


def _heuristic(hospital_id: str) -> dict:
    h = hd.get_hospital(hospital_id)
    baseline = h.er_crowd if h else 8
    bucket = int(time.time() // 300)  # stable within a 5-minute window, still demo-live
    seed = int.from_bytes(hashlib.md5(f"{hospital_id}:{bucket}".encode()).digest()[:4], "big")
    count = max(0, baseline + random.Random(seed).randint(-3, 3))
    return {"person_count": count, "method": "heuristic", "annotated_jpeg": None}


def estimate_crowd(image_bytes: bytes, hospital_id: str) -> dict:
    """Returns {"person_count": int, "method": str, "annotated_jpeg": bytes|None}."""
    cv2 = _cv2()
    img = None
    if cv2 is not None:
        import numpy as np
        arr = np.frombuffer(image_bytes, np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError("could not decode image bytes")

    # Tier 1: YOLOv8n
    if img is not None:
        model = _load_yolo()
        if model is not None:
            try:
                res = model.predict(img, conf=0.35, imgsz=640, classes=[0], verbose=False)[0]
                count = len(res.boxes)
                annotated = res.plot()
                ok, buf = cv2.imencode(".jpg", annotated)
                return {"person_count": int(count), "method": "yolov8n",
                        "annotated_jpeg": buf.tobytes() if ok else None}
            except Exception as exc:
                logger.warning("vision | yolo_failed | reason=%s", exc)

    # Tier 2: OpenCV HOG
    if img is not None:
        try:
            hog = cv2.HOGDescriptor()
            hog.setSVMDetector(cv2.HOGDescriptor_getDefaultPeopleDetector())
            rects, _ = hog.detectMultiScale(img, winStride=(8, 8), padding=(4, 4), scale=1.05)
            annotated = img.copy()
            for (x, y, w, h) in rects:
                cv2.rectangle(annotated, (x, y), (x + w, y + h), (0, 200, 0), 2)
            ok, buf = cv2.imencode(".jpg", annotated)
            return {"person_count": int(len(rects)), "method": "hog",
                    "annotated_jpeg": buf.tobytes() if ok else None}
        except Exception as exc:
            logger.warning("vision | hog_failed | reason=%s", exc)

    # Tier 3: deterministic heuristic
    return _heuristic(hospital_id)


if __name__ == "__main__":
    cv2 = _cv2()
    import numpy as np
    blank = np.zeros((240, 320, 3), np.uint8)
    ok, buf = cv2.imencode(".jpg", blank)
    out = estimate_crowd(buf.tobytes(), "H-KATRA-NSH")
    assert isinstance(out["person_count"], int) and out["method"] in ("yolov8n", "hog", "heuristic")
    print("vision_crowd OK —", {k: (type(v).__name__ if k == "annotated_jpeg" else v)
                                for k, v in out.items()})
