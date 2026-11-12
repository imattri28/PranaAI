"""Account + IP-based rate limiting backed by SQLite.

Sliding-window counter stored in the `rate_limit` table (created in Phase 0).
Architecture is a thin interface so the SQLite implementation can be swapped for
Redis later (multi-instance deployment) without changing callers.

No permanent lockout: on limit breach returns (False, retry_after_seconds) so
callers emit 429 with a Retry-After header.
"""
from __future__ import annotations

import os
import sqlite3
import threading
import time
from typing import Optional, Tuple

RATE_LIMIT_ENABLED = os.getenv("RATE_LIMIT_ENABLED", "true").lower() not in ("0", "false", "no", "")

# Default limits (tunable via env)
LOGIN_LIMIT = int(os.getenv("RATE_LIMIT_LOGIN", "10"))
LOGIN_WINDOW = int(os.getenv("RATE_LIMIT_LOGIN_WINDOW", "300"))   # 5 min
SIGNUP_LIMIT = int(os.getenv("RATE_LIMIT_SIGNUP", "5"))
SIGNUP_WINDOW = int(os.getenv("RATE_LIMIT_SIGNUP_WINDOW", "3600")) # 1 hour
FORGOT_LIMIT = int(os.getenv("RATE_LIMIT_FORGOT", "3"))
FORGOT_WINDOW = int(os.getenv("RATE_LIMIT_FORGOT_WINDOW", "3600"))
OTP_SEND_LIMIT = int(os.getenv("RATE_LIMIT_OTP_SEND", "5"))
OTP_SEND_WINDOW = int(os.getenv("RATE_LIMIT_OTP_SEND_WINDOW", "3600"))
OTP_VERIFY_LIMIT = int(os.getenv("RATE_LIMIT_OTP_VERIFY", "10"))
OTP_VERIFY_WINDOW = int(os.getenv("RATE_LIMIT_OTP_VERIFY_WINDOW", "300"))  # 5 min


class BaseRateLimiter:
    """Interface. Implement check() -> (allowed, retry_after_seconds)."""

    def check(self, key: str, limit: int, window_seconds: int) -> Tuple[bool, int]:
        raise NotImplementedError


class SQLiteRateLimiter(BaseRateLimiter):
    """Persistent sliding-window counter in the PRANA_DB rate_limit table."""

    def __init__(self, db_path: Optional[str] = None):
        self.db_path = db_path or os.getenv("PRANA_DB", "").strip()
        self._lock = threading.Lock()
        self._db_conn: Optional[sqlite3.Connection] = None
        # In-memory fallback for demo (no PRANA_DB) and tests.
        self._mem: dict[tuple[str, int], list[int]] = {}

    def _conn(self) -> Optional[sqlite3.Connection]:
        if not self.db_path:
            return None
        if self._db_conn is None:
            self._db_conn = sqlite3.connect(self.db_path, check_same_thread=False)
            self._db_conn.execute("PRAGMA journal_mode=WAL")
            self._db_conn.execute("PRAGMA synchronous=NORMAL")
        return self._db_conn

    def check(self, key: str, limit: int, window_seconds: int) -> Tuple[bool, int]:
        if not RATE_LIMIT_ENABLED:
            return True, 0

        now = int(time.time())
        window_start = now - (now % window_seconds)
        c = self._conn()

        with self._lock:
            if c is not None:
                c.execute(
                    "DELETE FROM rate_limit WHERE window_start < ?",
                    (window_start - window_seconds,),
                )
                row = c.execute(
                    "SELECT count FROM rate_limit WHERE key=? AND window_start=?",
                    (key, window_start),
                ).fetchone()
                count = (row[0] if row else 0) + 1
                c.execute(
                    "INSERT OR REPLACE INTO rate_limit(key, window_start, count) VALUES(?,?,?)",
                    (key, window_start, count),
                )
                c.commit()
            else:
                # In-memory fallback (single-process demo / tests)
                bucket = self._mem.get((key, window_start), [])
                bucket = [t for t in bucket if now - t < window_seconds]
                bucket.append(now)
                self._mem[(key, window_start)] = bucket
                count = len(bucket)

        if count > limit:
            retry_after = max(window_start + window_seconds - now, 1)
            return False, retry_after
        return True, 0


class RedisRateLimiter(BaseRateLimiter):
    """Stub for future multi-instance deployment (redis-py INCR + TTL)."""

    def __init__(self, url: Optional[str] = None):
        self.url = url or os.getenv("RATE_LIMIT_REDIS_URL", "")

    def check(self, key: str, limit: int, window_seconds: int) -> Tuple[bool, int]:
        # TODO: wire up redis-py INCR/EXPIRE when Redis is deployed.
        return True, 0


_default = SQLiteRateLimiter()


def limiter() -> BaseRateLimiter:
    return _default
