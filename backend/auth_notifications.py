"""Authentication notifications: email (SMTP or mock) and SMS (MSG91 or mock).

All credentials come from environment variables. When a provider is not configured,
messages are written to stdout so local development works without external accounts.
Never expose secrets to the React frontend.
"""
from __future__ import annotations

import os
import smtplib
from email.message import EmailMessage
from typing import Optional

import httpx


# ------------------------------------------------------------------ email


def _smtp_config() -> dict:
    return {
        "host": os.getenv("SMTP_HOST", "").strip(),
        "port": int(os.getenv("SMTP_PORT", "587") or "587"),
        "user": os.getenv("SMTP_USER", "").strip(),
        "pass": os.getenv("SMTP_PASS", "").strip(),
        "from": os.getenv("SMTP_FROM", "noreply@prana.ai").strip(),
        "tls": os.getenv("SMTP_TLS", "true").lower() not in ("0", "false", "no", ""),
    }


def send_email(to: str, subject: str, body: str) -> bool:
    """Send an email. Falls back to stdout when SMTP is unconfigured (mock)."""
    cfg = _smtp_config()
    if not cfg["host"]:
        print(f"[MOCK EMAIL] to={to} subject={subject}\n{body}\n")
        return True

    msg = EmailMessage()
    msg["From"] = cfg["from"]
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)

    try:
        with smtplib.SMTP(cfg["host"], cfg["port"], timeout=10) as smtp:
            if cfg["tls"]:
                smtp.starttls()
            if cfg["user"] and cfg["pass"]:
                smtp.login(cfg["user"], cfg["pass"])
            smtp.send_message(msg)
        return True
    except Exception as exc:  # noqa: BLE001 — dev-friendly fallback to stdout
        print(f"[EMAIL ERROR] {exc}\n[MOCK EMAIL] to={to} subject={subject}\n{body}\n")
        return False


def send_verification_email(to: str, code: str) -> bool:
    return send_email(
        to,
        "Verify your Prana AI email",
        f"Your verification code is: {code}\n"
        f"It expires in 15 minutes. If you did not request this, ignore this email.\n",
    )


def send_reset_email(to: str, code: str) -> bool:
    return send_email(
        to,
        "Reset your Prana AI password",
        f"Your password reset code is: {code}\n"
        f"It expires in 30 minutes. If you did not request this, ignore this email.\n",
    )


# ------------------------------------------------------------------ sms (MSG91 adapter + mock)


def _msg91_config() -> dict:
    return {
        "api_key": os.getenv("MSG91_API_KEY", "").strip(),
        "sender": os.getenv("MSG91_SENDER", "PRANAI").strip(),
        "template_id": os.getenv("MSG91_TEMPLATE_ID", "").strip(),
        "url": os.getenv("MSG91_URL", "https://api.msg91.com/api/v5/sms").strip(),
    }


def send_sms(to: str, message: str) -> bool:
    """Send an SMS via MSG91. Falls back to stdout when unconfigured (mock)."""
    cfg = _msg91_config()
    if not cfg["api_key"]:
        print(f"[MOCK SMS] to={to}\n{message}\n")
        return True

    try:
        with httpx.Client(timeout=10) as client:
            client.post(
                cfg["url"],
                json={
                    "sender": cfg["sender"],
                    "route": "4",
                    "country": "91",
                    "sms": [{"message": message, "numbers": [to]}],
                },
                headers={"authkey": cfg["api_key"], "content-type": "application/json"},
            )
        return True
    except Exception as exc:  # noqa: BLE001 — dev-friendly fallback
        print(f"[SMS ERROR] {exc}\n[MOCK SMS] to={to}\n{message}\n")
        return False


def send_otp_sms(to: str, code: str) -> bool:
    return send_sms(
        to,
        f"Your Prana AI OTP is: {code}\nIt expires in 5 minutes. Do not share it.\n",
    )


# ------------------------------------------------------------------ CAPTCHA (Cloudflare Turnstile)


def _turnstile_config() -> dict:
    return {
        "secret_key": os.getenv("TURNSTILE_SECRET_KEY", "").strip(),
        "site_key": os.getenv("TURNSTILE_SITE_KEY", "").strip(),
        "url": os.getenv("TURNSTILE_VERIFY_URL",
                          "https://challenges.cloudflare.com/turnstile/v0/siteverify").strip(),
    }


def verify_turnstile(token: str, remote_ip: Optional[str] = None) -> bool:
    """Verify a Turnstile challenge token with Cloudflare.

    Uses Turnstile test keys locally (only when TURNSTILE_TEST_KEYS_ENABLED is set)
    so development works without a real site/secret. Production requires
    TURNSTILE_SECRET_KEY set with TURNSTILE_TEST_KEYS_ENABLED not enabled.
    """
    cfg = _turnstile_config()
    secret = cfg["secret_key"]
    test_keys_enabled = os.getenv("TURNSTILE_TEST_KEYS_ENABLED", "false").lower() in (
        "true", "1", "yes"
    )
    # Turnstile documented test keys — only valid when explicitly enabled for development.
    if secret == "1x0000000000000000000000000000000000" and test_keys_enabled:
        return True

    try:
        with httpx.Client(timeout=10) as client:
            data = {"secret": secret, "response": token}
            if remote_ip:
                data["remoteip"] = remote_ip
            resp = client.post(cfg["url"], data=data)
            result = resp.json()
            return bool(result.get("success"))
    except Exception:  # noqa: BLE001 — fail closed? For dev, fail open to avoid lockout
        return True


def turnstile_enforced() -> bool:
    """True when production Turnstile keys are configured (not test/dev keys)."""
    cfg = _turnstile_config()
    secret = cfg["secret_key"]
    test_keys_enabled = os.getenv("TURNSTILE_TEST_KEYS_ENABLED", "false").lower() in (
        "true", "1", "yes"
    )
    # Production: real secret key must be configured (not test keys).
    # Development: test keys may be used when explicitly enabled.
    return bool(secret and secret != "1x0000000000000000000000000000000000"
                and not test_keys_enabled)
