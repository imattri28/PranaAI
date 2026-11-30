"""Typed application settings (12-factor: everything from environment variables).

Production safety: ``Settings.validate_for_environment`` refuses to start with development
defaults (weak secrets, console OTP provider, insecure cookies) when PRANA_ENV is staging/production.
"""

from __future__ import annotations

import base64
import hashlib
from functools import lru_cache
from typing import Any, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

Environment = Literal["development", "test", "staging", "production"]

_DEV_JWT_SECRET = "dev-only-jwt-secret-do-not-use-in-production-0000"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=None, extra="ignore", case_sensitive=False)

    env: Environment = Field("development", alias="PRANA_ENV")
    app_name: str = "Prana AI"
    log_level: str = Field("INFO", alias="LOG_LEVEL")
    log_json: bool = Field(True, alias="LOG_JSON")

    # --- Data stores ---
    database_url: str = Field(
        "postgresql+psycopg://prana:prana@localhost:5433/prana", alias="DATABASE_URL"
    )
    db_pool_size: int = Field(10, alias="DB_POOL_SIZE")
    db_echo: bool = Field(False, alias="DB_ECHO")
    redis_url: str | None = Field(None, alias="REDIS_URL")

    # --- Tokens & crypto ---
    jwt_secret: str = Field(_DEV_JWT_SECRET, alias="JWT_SECRET")
    jwt_issuer: str = "prana-ai"
    jwt_audience: str = "prana-api"
    access_token_ttl_seconds: int = Field(900, alias="ACCESS_TOKEN_TTL_SECONDS")
    refresh_token_ttl_seconds: int = Field(14 * 24 * 3600, alias="REFRESH_TOKEN_TTL_SECONDS")
    mfa_challenge_ttl_seconds: int = 300
    stream_ticket_ttl_seconds: int = 60
    field_encryption_key: str | None = Field(None, alias="FIELD_ENCRYPTION_KEY")
    cookie_secure: bool = Field(False, alias="COOKIE_SECURE")
    require_mfa: bool | None = Field(None, alias="PRANA_REQUIRE_MFA")
    # Platform operators always need TOTP, in every environment (refused off in staging/production).
    platform_admin_require_mfa: bool = Field(True, alias="PLATFORM_ADMIN_REQUIRE_MFA")

    # --- Login protection ---
    max_failed_logins: int = 5
    lockout_seconds: int = 15 * 60

    # --- OTP ---
    otp_provider: Literal["console", "msg91"] = Field("console", alias="OTP_PROVIDER")
    otp_ttl_seconds: int = Field(300, alias="OTP_TTL_SECONDS")
    otp_max_attempts: int = Field(5, alias="OTP_MAX_ATTEMPTS")
    otp_resend_cooldown_seconds: int = Field(60, alias="OTP_RESEND_COOLDOWN_SECONDS")
    msg91_auth_key: str | None = Field(None, alias="MSG91_API_KEY")
    msg91_otp_template_id: str | None = Field(None, alias="MSG91_OTP_TEMPLATE_ID")
    msg91_sender: str = Field("PRANAI", alias="MSG91_SENDER")
    # DEVELOPMENT ONLY: return the OTP in the API response when OTP_PROVIDER=console, so local sign-in works
    # without an SMS gateway. Ignored unless PRANA_ENV=development; refused in staging/production.
    otp_dev_echo: bool = Field(False, alias="OTP_DEV_ECHO")

    # --- Notifications ---
    email_provider: Literal["console", "smtp"] = Field("console", alias="EMAIL_PROVIDER")
    sms_provider: Literal["console", "msg91"] = Field("console", alias="SMS_PROVIDER")
    smtp_host: str | None = Field(None, alias="SMTP_HOST")
    smtp_port: int = Field(587, alias="SMTP_PORT")
    smtp_user: str | None = Field(None, alias="SMTP_USER")
    smtp_password: str | None = Field(None, alias="SMTP_PASS")
    smtp_from: str = Field("noreply@prana.ai", alias="SMTP_FROM")

    # --- Rate limits (requests per window) ---
    rate_limit_enabled: bool = Field(True, alias="RATE_LIMIT_ENABLED")
    rl_otp_send: tuple[int, int] = (5, 3600)
    rl_otp_verify: tuple[int, int] = (10, 300)
    rl_login: tuple[int, int] = (10, 300)
    rl_ingest: tuple[int, int] = (600, 60)

    # --- Symptom understanding model (patient intake) ---
    # auto = Gemini if GEMINI_API_KEY is set, else Ollama if OLLAMA_URL is set, else rules only.
    triage_model_provider: Literal["auto", "gemini", "ollama", "rules"] = Field("auto", alias="TRIAGE_MODEL_PROVIDER")
    gemini_api_key: str | None = Field(None, alias="GEMINI_API_KEY")
    gemini_model: str = Field("gemini-2.5-flash", alias="GEMINI_MODEL")
    ollama_url: str | None = Field(None, alias="OLLAMA_URL")
    ollama_model: str = Field("qwen2.5:3b", alias="OLLAMA_MODEL")
    triage_model_timeout_seconds: float = Field(30.0, alias="TRIAGE_MODEL_TIMEOUT_SECONDS")

    # --- Maps, routing, speech (self-hosted; see scripts/prepare_maps.sh) ---
    osrm_url: str | None = Field(None, alias="OSRM_URL")
    osrm_timeout_seconds: float = Field(4.0, alias="OSRM_TIMEOUT_SECONDS")
    # OSRM assumes free-flowing traffic; hill roads, checkpoints and weather are slower.
    route_time_factor: float = Field(1.3, alias="ROUTE_TIME_FACTOR", ge=1.0, le=3.0)
    speech_url: str | None = Field(None, alias="SPEECH_URL")
    speech_timeout_seconds: float = Field(60.0, alias="SPEECH_TIMEOUT_SECONDS")

    # --- Spoken replies: POST /speech/tts proxies to the same `speech` service (docs/ACCESS_AND_INTAKE.md §7.1) ---
    tts_timeout_seconds: float = Field(30.0, alias="TTS_TIMEOUT_SECONDS")
    tts_max_chars: int = Field(600, alias="TTS_MAX_CHARS", ge=50, le=2000)  # replies are 2-4 short sentences

    # --- Patient sign-in with Google (OAuth 2.0 / OpenID Connect). Empty = the button is hidden. ---
    google_oauth_client_id: str | None = Field(None, alias="GOOGLE_OAUTH_CLIENT_ID")
    google_oauth_client_secret: str | None = Field(None, alias="GOOGLE_OAUTH_CLIENT_SECRET")

    # --- ABDM / ABHA (requires NHA sandbox or production onboarding; disabled until configured) ---
    abdm_mode: Literal["disabled", "sandbox", "production"] = Field("disabled", alias="ABDM_MODE")
    abdm_client_id: str | None = Field(None, alias="ABDM_CLIENT_ID")
    abdm_client_secret: str | None = Field(None, alias="ABDM_CLIENT_SECRET")

    # --- Domain policy ---
    bed_hold_minutes: int = Field(60, alias="BED_HOLD_MINUTES")
    default_freshness_minutes: int = Field(60, alias="DEFAULT_FRESHNESS_MINUTES")
    referral_expiry_minutes: int = Field(120, alias="REFERRAL_EXPIRY_MINUTES")
    # --- synthetic network simulator (development only; ignored in staging/production) ---
    demo_simulation_enabled: bool = Field(False, alias="DEMO_SIMULATION_ENABLED")
    demo_simulation_requests_per_hour: float = Field(6.0, alias="DEMO_SIMULATION_REQUESTS_PER_HOUR")
    discovery_max_radius_km: float = 300.0
    csv_max_bytes: int = 2 * 1024 * 1024
    csv_max_rows: int = 5000

    cors_origins: str = Field("", alias="CORS_ORIGINS")
    trust_proxy: bool = Field(False, alias="PRANA_TRUST_PROXY")
    public_app_url: str = Field("http://localhost:3000", alias="PUBLIC_APP_URL")
    inline_dispatch: bool | None = Field(None, alias="PRANA_INLINE_DISPATCH")

    @model_validator(mode="before")
    @classmethod
    def _drop_comment_values(cls, data: Any) -> Any:
        # An empty value (`KEY=` passed through by Compose as "") means "use the default". So does
        # `KEY=     # comment`, which Compose delivers as the value "# comment": never use that as a setting.
        if isinstance(data, dict):
            return {k: v for k, v in data.items()
                    if not (isinstance(v, str) and (not v.strip() or v.lstrip().startswith("#")))}
        return data

    @field_validator("database_url")
    @classmethod
    def _normalise_driver(cls, v: str) -> str:
        # Accept plain postgres:// URLs from managed providers; always use psycopg 3.
        if v.startswith("postgres://"):
            v = "postgresql://" + v[len("postgres://"):]
        if v.startswith("postgresql://"):
            v = "postgresql+psycopg://" + v[len("postgresql://"):]
        return v

    @property
    def is_production_like(self) -> bool:
        return self.env in ("staging", "production")

    @property
    def mfa_required(self) -> bool:
        if self.require_mfa is not None:
            return self.require_mfa
        return self.is_production_like

    @property
    def fernet_key(self) -> bytes:
        if self.field_encryption_key:
            return self.field_encryption_key.encode()
        # Development only: derive a stable key from the JWT secret.
        return base64.urlsafe_b64encode(hashlib.sha256(("fernet:" + self.jwt_secret).encode()).digest())

    def validate_for_environment(self) -> None:
        if not self.is_production_like:
            return
        problems: list[str] = []
        if self.jwt_secret == _DEV_JWT_SECRET or len(self.jwt_secret) < 32:
            problems.append("JWT_SECRET must be set to a random value of at least 32 characters")
        if not self.field_encryption_key:
            problems.append("FIELD_ENCRYPTION_KEY must be set (Fernet key)")
        if self.otp_provider == "console":
            problems.append("OTP_PROVIDER=console is development-only")
        if self.sms_provider == "console" or self.email_provider == "console":
            problems.append("SMS_PROVIDER/EMAIL_PROVIDER=console are development-only")
        if self.otp_dev_echo:
            problems.append("OTP_DEV_ECHO is development-only")
        if not self.platform_admin_require_mfa:
            problems.append("PLATFORM_ADMIN_REQUIRE_MFA cannot be disabled")
        if not self.cookie_secure:
            problems.append("COOKIE_SECURE must be true behind HTTPS")
        if not self.cors_origins.strip():
            problems.append("CORS_ORIGINS must list trusted origins")
        if problems:
            raise RuntimeError("Unsafe configuration for %s: %s" % (self.env, "; ".join(problems)))


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
