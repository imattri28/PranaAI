"""Prometheus metrics (scraped from /api/v1/metrics). Labels are low-cardinality by design."""

from prometheus_client import Counter, Histogram

HTTP_REQUESTS = Counter("prana_http_requests_total", "HTTP requests", ["method", "route", "status"])
HTTP_LATENCY = Histogram("prana_http_request_duration_seconds", "HTTP request latency", ["method", "route"],
                         buckets=(0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10))
RESOURCE_UPDATES = Counter("prana_resource_updates_total", "Resource update outcomes", ["status", "source"])
OUTBOX_PUBLISHED = Counter("prana_outbox_published_total", "Outbox events published")
REFERRAL_TRANSITIONS = Counter("prana_referral_transitions_total", "Referral status transitions", ["to_status"])
