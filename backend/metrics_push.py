import os
import time
import logging
from typing import Optional

from prometheus_client import CollectorRegistry, push_to_gateway


def _get_pushgateway_url() -> Optional[str]:
    url = os.getenv("PUSHGATEWAY_URL")
    if url:
        return url.strip()
    return None


class PushGatewayPusher:
    """
    Push metrics to Prometheus Pushgateway on an interval.

    We intentionally avoid starting HTTP servers in non-FastAPI services.
    """

    def __init__(self, *, job: str, registry: CollectorRegistry, interval_sec: float):
        self.job = job
        self.registry = registry
        self.interval_sec = interval_sec
        self.last_push_ts = 0.0
        self.url = _get_pushgateway_url()

    def maybe_push(self, *, now: Optional[float] = None) -> None:
        if not self.url:
            return

        ts = time.monotonic() if now is None else now
        if self.last_push_ts and (ts - self.last_push_ts) < self.interval_sec:
            return

        try:
            push_to_gateway(self.url, job=self.job, registry=self.registry)
            self.last_push_ts = ts
        except Exception as e:
            # Avoid spamming logs; metrics are best-effort.
            logging.warning("Metrics push to %s failed: %s", self.url, e)

