from __future__ import annotations

import secrets
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Cookie, Header, Query, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from ..core import ratelimit
from ..core.config import get_settings
from ..core.context import current_client_ip
from ..core.deps import DB, CurrentPrincipal, OptionalPrincipal
from ..core.errors import AppError, NotAuthenticated, PermissionDenied
from ..core.security import constant_time_equals, create_jwt
from . import patient_login, service
from .models import User

router = APIRouter(tags=["auth"])

REFRESH_COOKIE = "prana_rt"
CSRF_COOKIE = "prana_csrf"
COOKIE_PATH = "/api/v1/auth"


# ------------------------------------------------------------------ schemas
class OtpRequest(BaseModel):
    phone: str = Field(min_length=10, max_length=16)


class OtpVerify(BaseModel):
    phone: str = Field(min_length=10, max_length=16)
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    full_name: str | None = Field(None, max_length=160)
    accept_terms: bool = False


class EmailCodeRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)


class EmailCodeVerify(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    full_name: str | None = Field(None, max_length=160)
    accept_terms: bool = False


class PasswordLogin(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)
    # Which sign-in page was used. "organisation" = Hospital & authority sign-in, "platform" = platform
    # operators. Omitted by API clients, which keeps the previous behaviour.
    portal: Literal["organisation", "platform"] | None = None


class MfaVerify(BaseModel):
    mfa_token: str
    code: str = Field(min_length=6, max_length=8)


class MfaCode(BaseModel):
    code: str = Field(min_length=6, max_length=8)


class InviteAccept(BaseModel):
    token: str
    password: str = Field(min_length=10, max_length=128)


class PasswordChange(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(min_length=10, max_length=128)


class RoleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    role: str
    hospital_id: uuid.UUID | None
    district_id: uuid.UUID | None
    state_code: str | None


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    full_name: str
    phone: str | None
    email: str | None
    status: str
    mfa_enabled: bool
    roles: list[RoleOut] = []


class SessionOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    mfa_verified: bool
    user: UserOut
    is_new_user: bool = False


class MfaChallengeOut(BaseModel):
    mfa_required: bool = True
    mfa_token: str


def user_out(user: User) -> UserOut:
    return UserOut(id=user.id, full_name=user.full_name, phone=user.phone, email=user.email, status=user.status,
                   mfa_enabled=user.mfa_enabled,
                   roles=[RoleOut.model_validate(a) for a in user.role_assignments])


# ------------------------------------------------------------------ cookies
def _set_session_cookies(response: Response, tokens: service.IssuedTokens) -> None:
    s = get_settings()
    response.set_cookie(REFRESH_COOKIE, tokens.refresh_token, max_age=s.refresh_token_ttl_seconds, httponly=True,
                        secure=s.cookie_secure, samesite="strict", path=COOKIE_PATH)
    # Double-submit CSRF token: readable by our JS, echoed back in X-Prana-CSRF on /refresh and /logout.
    response.set_cookie(CSRF_COOKIE, secrets.token_urlsafe(24), max_age=s.refresh_token_ttl_seconds,
                        httponly=False, secure=s.cookie_secure, samesite="strict", path="/")


def _clear_session_cookies(response: Response) -> None:
    response.delete_cookie(REFRESH_COOKIE, path=COOKIE_PATH)
    response.delete_cookie(CSRF_COOKIE, path="/")


def _check_csrf(csrf_cookie: str | None, csrf_header: str | None) -> None:
    if not csrf_cookie or not csrf_header or not constant_time_equals(csrf_cookie, csrf_header):
        raise PermissionDenied("Missing or invalid CSRF token", code="CSRF_FAILED")


def _session(response: Response, tokens: service.IssuedTokens, is_new: bool = False) -> SessionOut:
    _set_session_cookies(response, tokens)
    return SessionOut(access_token=tokens.access_token, expires_in=tokens.expires_in,
                      mfa_verified=tokens.mfa_verified, user=user_out(tokens.user), is_new_user=is_new)


def _ua(request: Request) -> str | None:
    return request.headers.get("user-agent")


# ------------------------------------------------------------------ patient OTP
@router.post("/auth/otp/request", summary="Send a one-time code to a mobile number")
def otp_request(body: OtpRequest, db: DB):
    s = get_settings()
    phone = service.normalise_phone(body.phone)
    ratelimit.hit(f"otp-send:ip:{current_client_ip()}", s.rl_otp_send[0] * 4, s.rl_otp_send[1])
    ratelimit.hit(f"otp-send:phone:{phone}", *s.rl_otp_send)
    return service.request_otp(db, phone)


@router.post("/auth/otp/verify", response_model=SessionOut, summary="Verify the code and sign in (creates patient)")
def otp_verify(body: OtpVerify, request: Request, response: Response, db: DB):
    s = get_settings()
    phone = service.normalise_phone(body.phone)
    ratelimit.hit(f"otp-verify:ip:{current_client_ip()}", s.rl_otp_verify[0] * 4, s.rl_otp_verify[1])
    ratelimit.hit(f"otp-verify:phone:{phone}", *s.rl_otp_verify)
    tokens, created = service.verify_otp(db, phone, body.code, full_name=body.full_name,
                                         accept_terms=body.accept_terms, user_agent=_ua(request))
    return _session(response, tokens, created)


# ------------------------------------------------------------------ patient email code & Google
OAUTH_COOKIE = "prana_oauth"
OAUTH_COOKIE_PATH = "/api/v1/auth/oauth"


@router.get("/auth/providers", summary="Which patient sign-in methods are available")
def providers():
    return patient_login.providers()


@router.post("/auth/email/request", summary="Email a one-time sign-in code (patients)")
def email_request(body: EmailCodeRequest, db: DB):
    s = get_settings()
    email = patient_login.valid_email(body.email)
    ratelimit.hit(f"otp-send:ip:{current_client_ip()}", s.rl_otp_send[0] * 4, s.rl_otp_send[1])
    ratelimit.hit(f"otp-send:email:{email}", *s.rl_otp_send)
    return patient_login.request_email_code(db, email)


@router.post("/auth/email/verify", response_model=SessionOut, summary="Verify an email code and sign in (patients)")
def email_verify(body: EmailCodeVerify, request: Request, response: Response, db: DB):
    s = get_settings()
    email = patient_login.valid_email(body.email)
    ratelimit.hit(f"otp-verify:ip:{current_client_ip()}", s.rl_otp_verify[0] * 4, s.rl_otp_verify[1])
    ratelimit.hit(f"otp-verify:email:{email}", *s.rl_otp_verify)
    tokens, created = patient_login.verify_email_code(db, email, body.code, full_name=body.full_name,
                                                      accept_terms=body.accept_terms, user_agent=_ua(request))
    return _session(response, tokens, created)


def _login_error(code: str) -> RedirectResponse:
    r = RedirectResponse(f"/care/login?oauth_error={code}", status_code=303)
    r.delete_cookie(OAUTH_COOKIE, path=OAUTH_COOKIE_PATH)
    return r


@router.get("/auth/oauth/google/start", summary="Start Google sign-in (OAuth 2.0 / OpenID Connect, PKCE)")
def google_start(return_to: str | None = Query(None, max_length=500)):
    ratelimit.hit(f"oauth-start:ip:{current_client_ip()}", 30, 300)
    if not patient_login.providers()["google"]:
        return _login_error("OAUTH_NOT_CONFIGURED")
    url, cookie = patient_login.google_start(return_to)
    r = RedirectResponse(url, status_code=303)
    # Lax: the cookie must come back on Google's top-level redirect to the callback.
    r.set_cookie(OAUTH_COOKIE, cookie, max_age=patient_login.OAUTH_STATE_TTL, httponly=True,
                 secure=get_settings().cookie_secure, samesite="lax", path=OAUTH_COOKIE_PATH)
    return r


@router.get("/auth/oauth/google/callback", include_in_schema=False)
def google_callback(request: Request, db: DB, code: str | None = Query(None, max_length=2048),
                    state: str | None = Query(None, max_length=200), error: str | None = Query(None, max_length=200),
                    prana_oauth: Annotated[str | None, Cookie()] = None):
    ratelimit.hit(f"oauth-callback:ip:{current_client_ip()}", 30, 300)
    try:
        tokens, return_to = patient_login.google_callback(db, code=code, state=state, error=error, cookie=prana_oauth,
                                                          user_agent=_ua(request))
    except AppError as exc:
        db.rollback()
        return _login_error(getattr(exc, "code", None) or "OAUTH_FAILED")
    r = RedirectResponse(return_to, status_code=303)
    _set_session_cookies(r, tokens)
    r.delete_cookie(OAUTH_COOKIE, path=OAUTH_COOKIE_PATH)
    return r


# ------------------------------------------------------------------ staff login
@router.post("/auth/login", response_model=SessionOut | MfaChallengeOut,
             summary="Hospital, authority and platform-operator sign-in (email + password, then TOTP)")
def login(body: PasswordLogin, request: Request, response: Response, db: DB):
    s = get_settings()
    ratelimit.hit(f"login:ip:{current_client_ip()}", s.rl_login[0] * 3, s.rl_login[1])
    ratelimit.hit(f"login:email:{service.normalise_email(body.email)}", *s.rl_login)
    result = service.password_login(db, body.email, body.password, user_agent=_ua(request), portal=body.portal)
    if isinstance(result, str):
        return MfaChallengeOut(mfa_token=result)
    return _session(response, result)


@router.post("/auth/mfa/verify", response_model=SessionOut, summary="Complete sign-in with a TOTP code")
def mfa_verify(body: MfaVerify, request: Request, response: Response, db: DB):
    s = get_settings()
    ratelimit.hit(f"mfa:ip:{current_client_ip()}", *s.rl_login)
    return _session(response, service.complete_mfa_login(db, body.mfa_token, body.code, user_agent=_ua(request)))


@router.post("/auth/mfa/setup", summary="Begin TOTP enrolment (returns secret & otpauth URI)")
def mfa_setup(principal: CurrentPrincipal, db: DB):
    if principal.kind != "USER":
        raise PermissionDenied("Not available for integrations")
    return service.start_mfa_enrolment(db, principal)


@router.post("/auth/mfa/activate", response_model=SessionOut, summary="Confirm TOTP enrolment")
def mfa_activate(body: MfaCode, principal: CurrentPrincipal, request: Request, response: Response, db: DB):
    return _session(response, service.activate_mfa(db, principal, body.code, user_agent=_ua(request)))


# ------------------------------------------------------------------ session lifecycle
@router.post("/auth/refresh", response_model=SessionOut, summary="Rotate the refresh token (cookie + CSRF header)")
def refresh(request: Request, response: Response, db: DB,
            prana_rt: Annotated[str | None, Cookie()] = None,
            prana_csrf: Annotated[str | None, Cookie()] = None,
            x_prana_csrf: Annotated[str | None, Header()] = None):
    _check_csrf(prana_csrf, x_prana_csrf)
    try:
        tokens = service.refresh(db, prana_rt, user_agent=_ua(request))
    except NotAuthenticated:
        _clear_session_cookies(response)
        raise
    return _session(response, tokens)


@router.post("/auth/logout", status_code=204, summary="Sign out (this device, or everywhere)")
def logout(response: Response, db: DB, principal: OptionalPrincipal, everywhere: bool = False,
           prana_rt: Annotated[str | None, Cookie()] = None,
           prana_csrf: Annotated[str | None, Cookie()] = None,
           x_prana_csrf: Annotated[str | None, Header()] = None):
    if prana_rt:
        _check_csrf(prana_csrf, x_prana_csrf)
    service.logout(db, prana_rt, everywhere=everywhere, principal=principal)
    _clear_session_cookies(response)
    response.status_code = 204
    return response


@router.post("/auth/invite/accept", status_code=204, summary="Set a password from an invitation link")
def invite_accept(body: InviteAccept, db: DB):
    ratelimit.hit(f"invite:ip:{current_client_ip()}", 10, 300)
    service.accept_invite(db, body.token, body.password)
    return Response(status_code=204)


@router.post("/auth/password", status_code=204, summary="Change password (revokes all sessions)")
def password_change(body: PasswordChange, principal: CurrentPrincipal, db: DB):
    service.change_password(db, principal, body.current_password, body.new_password)
    return Response(status_code=204)


@router.get("/me", response_model=UserOut, summary="Current user and role assignments")
def me(principal: CurrentPrincipal, db: DB):
    if principal.kind != "USER":
        raise PermissionDenied("Not available for integrations")
    user = db.execute(select(User).where(User.id == principal.user_id)).scalar_one()
    return user_out(user)


@router.post("/realtime/ticket", summary="Short-lived ticket for opening the SSE stream")
def stream_ticket(principal: CurrentPrincipal):
    # EventSource cannot send headers; a 60-second single-purpose ticket avoids long-lived tokens in URLs.
    s = get_settings()
    return {"ticket": create_jwt(str(principal.user_id), "stream", s.stream_ticket_ttl_seconds,
                                 {"mfa": principal.mfa_verified}),
            "expires_in": s.stream_ticket_ttl_seconds}


