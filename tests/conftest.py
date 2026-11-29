"""Root test configuration — runs before any test module imports the app.

Forces a dedicated test database so the suite can never touch development or production data.
Override with TEST_DATABASE_URL (e.g. in CI).
"""

import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKEND = os.path.join(ROOT, "backend")
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

os.environ["PRANA_ENV"] = "test"
os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+psycopg://prana:prana@localhost:5433/prana_test")
os.environ.pop("REDIS_URL", None)  # rate limiting / pub-sub use in-process fallbacks in tests
# Most fixtures sign platform operators in without TOTP; test_identity re-enables this to test enforcement.
os.environ.setdefault("PLATFORM_ADMIN_REQUIRE_MFA", "false")
os.environ.setdefault("LOG_JSON", "false")
os.environ.setdefault("LOG_LEVEL", "WARNING")
os.environ.setdefault("JWT_SECRET", "test-only-jwt-secret-0123456789abcdef0123456789")
