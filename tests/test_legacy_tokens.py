"""Legacy token age enforcement and migration-cutoff tests.

Legacy staff/patient tokens carry no iat (payload: {sub, exp[, patient_id]}), so
issuance age cannot be reliably derived. Policy: accept legacy tokens only during
the migration grace period (LEGACY_MIGRATION_CUTOFF, max 30 days); reject after.
"""
import base64
import hashlib
import hmac
import json
import os
import sys
import time

import pytest
from fastapi.testclient import TestClient

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))

import main as app_module  # noqa: E402
import auth_security as sec  # noqa: E402
import auth_sessions as ses  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app_module.app) as c:
        yield c


def _legacy_token(secret: str, sub: str, exp_seconds: int) -> str:
    """Create a legacy-style token: base64url(payload).sig with payload {sub, exp}.
    No jti claim. exp_seconds is relative to now."""
    payload = json.dumps({"sub": sub, "exp": int(time.time()) + exp_seconds})
    data = base64.urlsafe_b64encode(payload.encode()).rstrip(b"=").decode()
    sig = base64.urlsafe_b64encode(
        hmac.new(secret.encode(), data.encode(), hashlib.sha256).digest()
    ).rstrip(b"=").decode()
    return f"{data}.{sig}"


def _new_token(sub: str, ttl_seconds: int = 86400) -> str:
    """Create a new JTI-based token via a real session (registered)."""
    return ses.create_session(sub=sub, role="staff", display_name=sub, ttl=ttl_seconds)["token"]


def _verify(role: str, token: str):
    return ses.verify_session(token, role)


class TestLegacyTokenAge:
    """Legacy token migration-cutoff enforcement tests."""

    def test_legacy_token_within_grace_period(self, client, monkeypatch):
        """Legacy token (future exp) accepted during migration grace period."""
        monkeypatch.setattr(sec, "LEGACY_MIGRATION_CUTOFF", int(time.time()) + 86400)
        token = _legacy_token(sec.AUTH_SECRET, "staff", exp_seconds=86400)
        data = _verify("staff", token)
        assert data is not None and data.get("legacy") is True

    def test_legacy_token_expired(self, client):
        """Legacy token rejected when exp is in the past."""
        token = _legacy_token(sec.AUTH_SECRET, "staff", exp_seconds=-86400)
        assert _verify("staff", token) is None

    def test_legacy_token_future_expiry_but_after_cutoff(self, client, monkeypatch):
        """Legacy token with future exp rejected when migration cutoff has passed."""
        monkeypatch.setattr(sec, "LEGACY_MIGRATION_CUTOFF", int(time.time()) - 1)
        token = _legacy_token(sec.AUTH_SECRET, "staff", exp_seconds=86400)
        assert _verify("staff", token) is None

    def test_legacy_token_after_migration_cutoff(self, client, monkeypatch):
        """Legacy token rejected after migration cutoff regardless of future exp."""
        monkeypatch.setattr(sec, "LEGACY_MIGRATION_CUTOFF", int(time.time()) - 3600)
        token = _legacy_token(sec.AUTH_SECRET, "staff", exp_seconds=7 * 86400)
        assert _verify("staff", token) is None

    def test_new_jti_token_unaffected_by_cutoff(self, client, monkeypatch):
        """New JTI-based token accepted even after legacy migration cutoff."""
        monkeypatch.setattr(sec, "LEGACY_MIGRATION_CUTOFF", int(time.time()) - 1)
        token = _new_token("staff", ttl_seconds=86400)
        data = _verify("staff", token)
        assert data is not None and data.get("jti") and data.get("legacy") is False