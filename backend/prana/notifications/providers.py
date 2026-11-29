"""Delivery provider abstraction. Business code depends on ``SmsProvider``/``EmailProvider`` only.

* ``Console*`` providers are DEVELOPMENT-ONLY: they log the message instead of sending it.
  ``Settings.validate_for_environment`` refuses to start staging/production with them.
* ``Msg91SmsProvider`` and ``SmtpEmailProvider`` implement the real vendors. MSG91 has NOT been verified
  against a live account in this repository — it requires a DLT-registered template and an auth key.
"""

from __future__ import annotations

import logging
import smtplib
import ssl
from email.message import EmailMessage
from typing import Protocol

import httpx

from ..core.config import get_settings

log = logging.getLogger("prana.notify")


class DeliveryError(RuntimeError):
    pass


class SmsProvider(Protocol):
    name: str

    def send(self, to_e164: str, message: str, *, template_id: str | None = None,
             variables: dict[str, str] | None = None) -> str: ...


class EmailProvider(Protocol):
    name: str

    def send(self, to: str, subject: str, body: str) -> str: ...


class ConsoleSmsProvider:
    """DEVELOPMENT ONLY. Writes the SMS to the application log."""

    name = "console"

    def send(self, to_e164: str, message: str, *, template_id: str | None = None,
             variables: dict[str, str] | None = None) -> str:
        log.warning("DEV SMS (not sent)", extra={"to": to_e164, "sms_body": message})
        return "console"


class ConsoleEmailProvider:
    """DEVELOPMENT ONLY. Writes the email to the application log."""

    name = "console"

    def send(self, to: str, subject: str, body: str) -> str:
        log.warning("DEV EMAIL (not sent)", extra={"to": to, "subject": subject, "email_body": body})
        return "console"


class Msg91SmsProvider:
    """MSG91 Flow API (India, DLT templates). Untested without real credentials."""

    name = "msg91"
    url = "https://control.msg91.com/api/v5/flow/"

    def __init__(self, auth_key: str, sender: str):
        self.auth_key, self.sender = auth_key, sender

    def send(self, to_e164: str, message: str, *, template_id: str | None = None,
             variables: dict[str, str] | None = None) -> str:
        if not template_id:
            raise DeliveryError("MSG91 requires a DLT template id")
        payload = {"template_id": template_id, "sender": self.sender, "short_url": "0",
                   "recipients": [{"mobiles": to_e164.lstrip("+"), **(variables or {})}]}
        try:
            r = httpx.post(self.url, json=payload, headers={"authkey": self.auth_key}, timeout=10)
        except httpx.HTTPError as exc:
            raise DeliveryError(f"MSG91 unreachable: {exc.__class__.__name__}") from exc
        if r.status_code >= 300:
            raise DeliveryError(f"MSG91 rejected request: HTTP {r.status_code}")
        # MSG91 can answer HTTP 200 with {"type": "error", "message": ...} (bad template, DLT mismatch, no balance).
        try:
            body = r.json()
        except ValueError:
            body = {}
        if isinstance(body, dict) and str(body.get("type", "")).lower() == "error":
            raise DeliveryError(f"MSG91 rejected request: {str(body.get('message', 'unknown error'))[:120]}")
        return "msg91"


class SmtpEmailProvider:
    name = "smtp"

    def __init__(self, host: str, port: int, user: str | None, password: str | None, sender: str):
        self.host, self.port, self.user, self.password, self.sender = host, port, user, password, sender

    def send(self, to: str, subject: str, body: str) -> str:
        msg = EmailMessage()
        msg["From"], msg["To"], msg["Subject"] = self.sender, to, subject
        msg.set_content(body)
        try:
            with smtplib.SMTP(self.host, self.port, timeout=10) as smtp:
                smtp.starttls(context=ssl.create_default_context())
                if self.user:
                    smtp.login(self.user, self.password or "")
                smtp.send_message(msg)
        except (OSError, smtplib.SMTPException) as exc:
            raise DeliveryError(f"SMTP delivery failed: {exc.__class__.__name__}") from exc
        return "smtp"


_sms_override: SmsProvider | None = None
_email_override: EmailProvider | None = None


def set_providers_for_tests(sms: SmsProvider | None = None, email: EmailProvider | None = None) -> None:
    global _sms_override, _email_override
    _sms_override, _email_override = sms, email


def sms_provider() -> SmsProvider:
    if _sms_override is not None:
        return _sms_override
    s = get_settings()
    if s.sms_provider == "msg91" or s.otp_provider == "msg91":
        if not s.msg91_auth_key:
            raise DeliveryError("MSG91_API_KEY is not configured")
        return Msg91SmsProvider(s.msg91_auth_key, s.msg91_sender)
    return ConsoleSmsProvider()


def email_provider() -> EmailProvider:
    if _email_override is not None:
        return _email_override
    s = get_settings()
    if s.email_provider == "smtp":
        if not s.smtp_host:
            raise DeliveryError("SMTP_HOST is not configured")
        return SmtpEmailProvider(s.smtp_host, s.smtp_port, s.smtp_user, s.smtp_password, s.smtp_from)
    return ConsoleEmailProvider()
