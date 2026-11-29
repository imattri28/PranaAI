"""ABDM / ABHA integration adapter.

ABHA verification and profile retrieval are only possible through the National Health Authority's ABDM APIs,
after the deploying organisation has registered as an ABDM integrator and received sandbox (then production)
client credentials. An ABHA number is NOT a lookup key: retrieving a profile needs the patient to authenticate
(Aadhaar / mobile OTP issued by ABDM) and to consent.

This module is the seam the rest of the platform depends on. Until a real connector is built and tested against
the ABDM sandbox, ``status()`` reports ``available: False`` and the UI says so. Nothing here fabricates ABHA
data (the legacy ``/api/abha/{id}`` endpoint returns a mock FHIR bundle and must never feed patient profiles).
See docs/INTEGRATION_GUIDE.md "ABDM / ABHA" for the onboarding steps and the configuration needed.
"""

from __future__ import annotations

from typing import Any, Protocol

from ..core.config import get_settings


class AbhaConnector(Protocol):
    def start_verification(self, abha_number_or_address: str) -> dict[str, Any]: ...

    def complete_verification(self, txn_id: str, otp: str) -> dict[str, Any]: ...


def status() -> dict[str, Any]:
    s = get_settings()
    if s.abdm_mode == "disabled":
        return {"available": False, "mode": "disabled",
                "reason": "ABHA linking is not switched on for this Prana AI deployment yet. "
                          "You can continue with your verified mobile number."}
    if not (s.abdm_client_id and s.abdm_client_secret):
        return {"available": False, "mode": s.abdm_mode,
                "reason": "ABHA linking is not configured (ABDM client credentials are missing)."}
    return {"available": False, "mode": s.abdm_mode,
            "reason": "ABHA linking needs an ABDM connector that has passed sandbox testing. "
                      "It is not available yet; continue with your verified mobile number."}
