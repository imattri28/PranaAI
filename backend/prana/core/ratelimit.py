"""Fixed-window rate limiter: Redis when REDIS_URL is set (multi-instance safe), in-process otherwise."""

from __future__ import annotations

import logging
import threading
import time

from .config import get_settings
from .errors import RateLimited

log = logging.getLogger("prana.ratelimit")


class _MemoryWindow:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, tuple[int, int]] = {}

    def hit(self, key: str, window: int) -> tuple[int, int]:
        now = int(time.time())
        bucket_start = now - now % window
        with self._lock:
            start, count = self._buckets.get(key, (bucket_start, 0))
            if start != bucket_start:
                start, count = bucket_start, 0
            count += 1
            self._buckets[key] = (start, count)
            if len(self._buckets) > 50_000:  # bound memory under abuse
                self._buckets = {k: v for k, v in self._buckets.items() if v[0] == bucket_start}
        return count, start + window - now

    def clear(self) -> None:
        with self._lock:
            self._buckets.clear()


_memory = _MemoryWindow()
_redis_client = None


def _redis():
    global _redis_client
    url = get_settings().redis_url
    if not url:
        return None
    if _redis_client is None:
        import redis

        _redis_client = redis.Redis.from_url(url, socket_timeout=0.5, socket_connect_timeout=0.5)
    return _redis_client


def hit(key: str, limit: int, window: int) -> None:
    """Count one request for ``key``; raise RateLimited when over ``limit`` in ``window`` seconds."""
    if not get_settings().rate_limit_enabled:
        return
    full_key = f"prana:rl:{key}"
    count: int
    retry_after: int
    client = _redis()
    if client is not None:
        try:
            now = int(time.time())
            bucket = f"{full_key}:{now - now % window}"
            pipe = client.pipeline()
            pipe.incr(bucket)
            pipe.expire(bucket, window + 1)
            count = int(pipe.execute()[0])
            retry_after = window - now % window
        except Exception:  # Redis outage must not take auth down; degrade to local limits.
            log.warning("redis_rate_limit_unavailable")
            count, retry_after = _memory.hit(full_key, window)
    else:
        count, retry_after = _memory.hit(full_key, window)
    if count > limit:
        raise RateLimited("Too many requests. Please try again later.",
                          details={"retry_after": retry_after},
                          headers={"Retry-After": str(max(retry_after, 1))})


def reset_memory() -> None:
    _memory.clear()
