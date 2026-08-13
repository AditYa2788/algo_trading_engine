"""
candle_builder.py — OHLCV candle aggregator

Subscribes to the Redis pub/sub channel and listens for TRADE events.
On every trade it updates in-memory candles for each resolution and
persists completed candles to Redis Sorted Sets keyed by timestamp score.

Keys written:
    history:ohlcv:1s   – 1-second bars
    history:ohlcv:5s   – 5-second bars
    history:ohlcv:15s  – 15-second bars
    history:ohlcv:1m   – 1-minute bars
    history:ohlcv:5m   – 5-minute bars
    history:ohlcv:15m  – 15-minute bars
    history:ohlcv:1h   – 1-hour bars

Each member is a JSON-encoded candle: {"t", "o", "h", "l", "c", "v"}
Score = t (unix timestamp of the bar open) → ZRANGEBYSCORE range queries are O(log N).

Retention: 24 hours per resolution (older members pruned on every finalize).
"""

import os
import json
import time
import logging

import redis

from env_loader import load_backend_env
from log_config import setup_logging

load_backend_env()
setup_logging("candle_builder")

REDIS_HOST           = os.getenv("REDIS_HOST", "localhost")
REDIS_PORT           = int(os.getenv("REDIS_PORT", "6379"))
REDIS_DB             = int(os.getenv("REDIS_DB", "0"))
REDIS_PUBSUB_CHANNEL = os.getenv("REDIS_PUBSUB_CHANNEL", "market_updates")

# How long to retain candles per resolution.
# High-frequency bars are expensive in Redis memory, so keep them short.
# Low-frequency bars are cheap — keep them much longer.
# All values can be overridden via environment variables.
RETENTION: dict[int, int] = {
    1:     int(os.getenv("CANDLE_RETAIN_1S",   str(86_400))),       # 24 h
    5:     int(os.getenv("CANDLE_RETAIN_5S",   str(86_400))),       # 24 h
    15:    int(os.getenv("CANDLE_RETAIN_15S",  str(86_400))),       # 24 h
    60:    int(os.getenv("CANDLE_RETAIN_1M",   str(7  * 86_400))),  # 7 d
    300:   int(os.getenv("CANDLE_RETAIN_5M",   str(30 * 86_400))),  # 30 d
    900:   int(os.getenv("CANDLE_RETAIN_15M",  str(30 * 86_400))),  # 30 d
    3_600: int(os.getenv("CANDLE_RETAIN_1H",   str(90 * 86_400))),  # 90 d
}

# interval in seconds → Redis key suffix
RESOLUTIONS: dict[int, str] = {
    1:     "1s",
    5:     "5s",
    15:    "15s",
    60:    "1m",
    300:   "5m",
    900:   "15m",
    3_600: "1h",
}


def _bucket(ts: float, interval: int) -> int:
    """Floor a unix timestamp to the start of its interval bucket."""
    return int(ts) // interval * interval


class CandleBuilder:
    """
    Maintains one open (in-progress) candle per resolution.
    When a trade crosses into a new bucket, the previous candle is
    serialised and written to the sorted set.
    """

    def __init__(self, r: redis.Redis) -> None:
        self.r = r
        # {interval_sec: {"t": int, "o": float, "h": float, "l": float, "c": float, "v": float}}
        self._open: dict[int, dict] = {}

    def on_trade(self, price: float, volume: float, ts: float) -> None:
        pipe = self.r.pipeline(transaction=False)

        for interval, suffix in RESOLUTIONS.items():
            key = f"history:ohlcv:{suffix}"
            t   = _bucket(ts, interval)
            cur = self._open.get(interval)

            if cur is None or t > cur["t"]:
                # ── Finalize the previous candle ──────────────────────────────
                if cur is not None:
                    pipe.zadd(key, {json.dumps(cur): cur["t"]})
                    pipe.zremrangebyscore(key, 0, ts - RETENTION[interval])
                    logging.debug(
                        "[%s] finalized t=%s o=%.4f h=%.4f l=%.4f c=%.4f v=%.4f",
                        suffix, cur["t"], cur["o"], cur["h"], cur["l"], cur["c"], cur["v"],
                    )

                # ── Open a new candle ─────────────────────────────────────────
                self._open[interval] = {
                    "t": t,
                    "o": price,
                    "h": price,
                    "l": price,
                    "c": price,
                    "v": round(volume, 8),
                }
            else:
                # ── Update the in-progress candle (no Redis write yet) ────────
                if price > cur["h"]:
                    cur["h"] = price
                if price < cur["l"]:
                    cur["l"] = price
                cur["c"] = price
                cur["v"] = round(cur["v"] + volume, 8)

        pipe.execute()


def _connect() -> redis.Redis:
    socket_path = "/var/run/redis/redis.sock"
    if os.path.exists(socket_path):
        logging.info("Connecting via Unix socket %s", socket_path)
        return redis.Redis(unix_socket_path=socket_path, db=REDIS_DB, decode_responses=True)
    logging.info("Connecting via TCP %s:%s", REDIS_HOST, REDIS_PORT)
    return redis.Redis(host=REDIS_HOST, port=REDIS_PORT, db=REDIS_DB, decode_responses=True)


def main() -> None:
    r       = _connect()
    builder = CandleBuilder(r)
    pubsub  = r.pubsub()
    pubsub.subscribe(REDIS_PUBSUB_CHANNEL)

    logging.info(
        "Candle builder ready — subscribed to '%s', tracking %d resolutions: %s",
        REDIS_PUBSUB_CHANNEL,
        len(RESOLUTIONS),
        ", ".join(RESOLUTIONS.values()),
    )

    for message in pubsub.listen():
        if message["type"] != "message":
            continue

        try:
            payload = json.loads(message["data"])
        except (json.JSONDecodeError, TypeError):
            continue

        if payload.get("event") != "TRADE":
            continue

        try:
            price  = float(payload["price"])
            volume = float(payload["volume"])
            ts     = float(payload.get("ts") or time.time())
        except (KeyError, ValueError, TypeError) as exc:
            logging.warning("Malformed TRADE payload — %s: %s", exc, payload)
            continue

        builder.on_trade(price, volume, ts)


if __name__ == "__main__":
    main()
