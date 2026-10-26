"""Prana AI — 60-minute ICU bed availability predictor (spec §9.5).

XGBoost model trained on ~5,000 synthetic rows; falls back to a deterministic
rate-based heuristic whenever the model or its dependencies are unavailable (R-02).
Never imports FastAPI (§5.1).
"""
from __future__ import annotations

import logging
import os
from pathlib import Path

logger = logging.getLogger("prana.ml")

FEATURES = ["hour", "dow", "occupied", "total_icu", "admissions_3h", "discharges_3h",
            "surge_flag", "weather_severity"]
MODEL_PATH = Path(__file__).with_name("models") / "bed_model.joblib"

_model = None
_sigma = None
STATUS = {"method": "heuristic"}  # reported by /api/health

try:  # optional deps — heuristic keeps the module importable without them (R-02)
    import joblib
    import numpy as np
    import pandas as pd
    from xgboost import XGBRegressor
    _DEPS = True
except Exception as _exc:  # pragma: no cover - exercised only on stripped installs
    _DEPS = False
    logger.warning("ml | deps_unavailable | reason=%s", _exc)


def _gen_synthetic(n: int = 5000, seed: int = 42):
    """Realistic hourly profiles: discharges peak late morning, admissions peak
    evening/night, +25% volume on surge days (spec §9.5 pt.1)."""
    rng = np.random.default_rng(seed)
    hour = rng.integers(0, 24, n)
    dow = rng.integers(0, 7, n)
    total = rng.integers(6, 31, n)
    surge = rng.choice([0, 1], n, p=[0.8, 0.2])
    weather = rng.choice([0, 1, 2], n, p=[0.6, 0.3, 0.1])

    adm_profile = np.array([1.3, 1.3, 1.1, 0.9, 0.8, 0.8, 0.9, 1.0, 1.0, 1.0,
                            1.0, 1.1, 1.1, 1.1, 1.1, 1.2, 1.3, 1.5, 1.7, 1.7,
                            1.6, 1.5, 1.4, 1.4])
    dis_profile = np.array([0.3, 0.3, 0.3, 0.4, 0.5, 0.7, 0.9, 1.2, 1.5, 1.7,
                            1.8, 1.8, 1.7, 1.5, 1.2, 1.0, 0.8, 0.7, 0.6, 0.5,
                            0.5, 0.4, 0.4, 0.3])
    lam_adm = total * 0.04 * adm_profile[hour] * (1 + 0.25 * surge) * (1 + 0.15 * weather)
    lam_dis = total * 0.04 * dis_profile[hour]
    adm3 = rng.poisson(lam_adm * 3).astype(float)
    dis3 = rng.poisson(lam_dis * 3).astype(float)
    occupied = np.clip(np.round(rng.normal(0.7, 0.12, n) * total), 0, total)
    free_now = total - occupied
    free60 = np.clip(free_now + lam_dis - lam_adm + rng.normal(0, 0.35, n), 0, total)

    df = pd.DataFrame({"hour": hour, "dow": dow, "occupied": occupied, "total_icu": total,
                       "admissions_3h": adm3, "discharges_3h": dis3, "surge_flag": surge,
                       "weather_severity": weather, "target": free60})
    return df


def train_and_save(path: str | None = None, seed: int = 42) -> None:
    """Train on synthetic data and persist model + residual sigma. Cheap (<10 s CPU)."""
    global _model, _sigma, STATUS
    if not _DEPS:
        raise RuntimeError("ML dependencies unavailable")
    out = Path(path) if path else MODEL_PATH
    out.parent.mkdir(parents=True, exist_ok=True)
    df = _gen_synthetic(seed=seed)
    model = XGBRegressor(n_estimators=150, max_depth=4, learning_rate=0.08,
                         random_state=seed)
    model.fit(df[FEATURES], df["target"])
    sigma = float(np.std(df["target"] - model.predict(df[FEATURES])))
    joblib.dump({"model": model, "sigma": sigma}, out)
    _model, _sigma = model, sigma
    STATUS["method"] = "xgboost"
    logger.info("ml | trained | rows=%d sigma=%.3f path=%s", len(df), sigma, out)


def _heuristic(features: dict) -> dict:
    total = float(features.get("total_icu", 0) or 0)
    occupied = float(features.get("occupied", 0) or 0)
    free_now = max(0.0, total - occupied)
    adm = float(features.get("admissions_3h", 0) or 0)
    dis = float(features.get("discharges_3h", 0) or 0)
    value = free_now + 0.6 * (dis / 3.0) - 0.6 * (adm / 3.0)   # §9.5 pt.4
    value = min(max(value, 0.0), total)
    return {"value": round(value, 2), "ci": [round(max(0.0, value - 1.0), 2),
                                             round(min(total, value + 1.0), 2)],
            "method": "heuristic"}


def predict_free_beds(features: dict) -> dict:
    """Returns {"value": float, "ci": [lo, hi], "method": "xgboost"|"heuristic"}."""
    if _model is None:
        return _heuristic(features)
    try:
        x = pd.DataFrame([{k: features.get(k, 0) for k in FEATURES}])
        value = float(_model.predict(x)[0])
        total = float(features.get("total_icu", 0) or 0)
        value = min(max(value, 0.0), total)
        band = 1.96 * max(_sigma or 0.5, 0.25)
        return {"value": round(value, 2),
                "ci": [round(max(0.0, value - band), 2), round(min(total, value + band), 2)],
                "method": "xgboost"}
    except Exception as exc:  # any inference failure → heuristic (R-02)
        logger.warning("ml | predict_failed | reason=%s", exc)
        return _heuristic(features)


def _load_or_train() -> None:
    if not _DEPS:
        return
    try:
        if MODEL_PATH.exists():
            blob = joblib.load(MODEL_PATH)
            globals()["_model"], globals()["_sigma"] = blob["model"], blob["sigma"]
            STATUS["method"] = "xgboost"
            logger.info("ml | loaded | path=%s", MODEL_PATH)
            return
        train_and_save()  # import-time one-shot train if the file is missing (§9.5 pt.3)
    except Exception as exc:
        logger.warning("ml | init_failed | reason=%s", exc)
        STATUS["method"] = "heuristic"


_load_or_train()


if __name__ == "__main__":
    out = predict_free_beds({"hour": 10, "dow": 1, "occupied": 18, "total_icu": 20,
                             "admissions_3h": 3, "discharges_3h": 4, "surge_flag": 1,
                             "weather_severity": 0})
    assert set(out) == {"value", "ci", "method"} and out["ci"][0] <= out["value"] <= out["ci"][1]
    print("ml_predictor OK —", out)
