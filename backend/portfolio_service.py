"""
Portfolio Service — subscribes to market_updates Pub/Sub and maintains
per-user portfolio state in Redis.

Listens for:
  TRADE  — updates cash + position for buyer and seller (if known users)
  FILLED — (informational, portfolio already updated per-trade)

Portfolio Redis key:  portfolio:{user_id}  (Hash)
  cash           float   remaining cash balance
  position       float   net units held (negative = short)
  avg_cost       float   volume-weighted average entry cost
  realized_pnl   float   cumulative realised P&L from closed positions

The service also publishes PORTFOLIO events back to market_updates so the
broadcaster can forward them to the correct WebSocket client.
"""

import os
import json
import logging
from pathlib import Path
from dotenv import load_dotenv
import redis

load_dotenv(Path(__file__).parent / '.env')

REDIS_HOST           = os.getenv('REDIS_HOST', 'localhost')
REDIS_PORT           = int(os.getenv('REDIS_PORT', '6379'))
REDIS_DB             = int(os.getenv('REDIS_DB', '0'))
REDIS_PUBSUB_CHANNEL = os.getenv('REDIS_PUBSUB_CHANNEL', 'market_updates')
STARTING_CAPITAL     = float(os.getenv('STARTING_CAPITAL', '100000'))

logging.basicConfig(level=logging.INFO, format="%(asctime)s | PORTFOLIO | %(message)s")

# Known user_ids — must mirror what api_gateway.py defines.
# Only trades involving these IDs will trigger portfolio updates.
KNOWN_USERS = {
    "a1b2c3d4-demo-0001-0000-000000000001",
    "a1b2c3d4-judg-0002-0000-000000000002",
    "a1b2c3d4-bot0-0003-0000-000000000003",
}


def _get_portfolio(r, user_id):
    raw = r.hgetall(f"portfolio:{user_id}")
    if not raw:
        return {"cash": STARTING_CAPITAL, "position": 0.0, "avg_cost": 0.0, "realized_pnl": 0.0}
    return {
        "cash":         float(raw.get("cash", STARTING_CAPITAL)),
        "position":     float(raw.get("position", 0)),
        "avg_cost":     float(raw.get("avg_cost", 0)),
        "realized_pnl": float(raw.get("realized_pnl", 0)),
    }


def _save_portfolio(r, user_id, p):
    r.hset(f"portfolio:{user_id}", mapping={
        "cash":         str(round(p["cash"], 4)),
        "position":     str(round(p["position"], 4)),
        "avg_cost":     str(round(p["avg_cost"], 4)),
        "realized_pnl": str(round(p["realized_pnl"], 4)),
    })


def _publish_portfolio(r, user_id, p):
    r.publish(REDIS_PUBSUB_CHANNEL, json.dumps({
        "event":        "PORTFOLIO",
        "user_id":      user_id,
        "cash":         round(p["cash"], 2),
        "position":     round(p["position"], 4),
        "avg_cost":     round(p["avg_cost"], 4),
        "realized_pnl": round(p["realized_pnl"], 2),
    }))


def apply_buy(p, price, qty):
    """User bought qty units at price."""
    cost = price * qty
    p["cash"] -= cost
    old_pos = p["position"]
    new_pos = old_pos + qty

    if old_pos >= 0:
        # Adding to long or opening new long — update avg cost
        old_value = p["avg_cost"] * old_pos
        p["avg_cost"] = (old_value + cost) / new_pos if new_pos != 0 else 0.0
    else:
        # Covering a short — realise P&L at the difference
        cover_qty = min(qty, abs(old_pos))
        p["realized_pnl"] += (p["avg_cost"] - price) * cover_qty
        if new_pos > 0:
            # Flipped from short to long — remainder starts a new long position
            p["avg_cost"] = price
        elif new_pos == 0:
            p["avg_cost"] = 0.0

    p["position"] = new_pos


def apply_sell(p, price, qty):
    """User sold qty units at price."""
    proceeds = price * qty
    p["cash"] += proceeds
    old_pos = p["position"]
    new_pos = old_pos - qty

    if old_pos <= 0:
        # Adding to short or opening new short — update avg cost
        old_value = abs(p["avg_cost"] * old_pos)
        p["avg_cost"] = (old_value + proceeds) / abs(new_pos) if new_pos != 0 else 0.0
    else:
        # Closing a long — realise P&L
        close_qty = min(qty, old_pos)
        p["realized_pnl"] += (price - p["avg_cost"]) * close_qty
        if new_pos < 0:
            p["avg_cost"] = price
        elif new_pos == 0:
            p["avg_cost"] = 0.0

    p["position"] = new_pos


def run():
    r = redis.Redis(host=REDIS_HOST, port=REDIS_PORT, db=REDIS_DB, decode_responses=True)
    pubsub = r.pubsub()
    pubsub.subscribe(REDIS_PUBSUB_CHANNEL)
    logging.info(f"Subscribed to '{REDIS_PUBSUB_CHANNEL}' — watching for TRADE events with known user_ids")

    for message in pubsub.listen():
        if message['type'] != 'message':
            continue

        try:
            payload = json.loads(message['data'])
        except (json.JSONDecodeError, TypeError):
            continue

        if payload.get('event') != 'TRADE':
            continue

        price  = payload.get('price', 0)
        volume = payload.get('volume', 0)
        if price <= 0 or volume <= 0:
            continue

        buyer_id  = payload.get('buyer_id', '')
        seller_id = payload.get('seller_id', '')

        # Process buyer portfolio
        if buyer_id in KNOWN_USERS:
            p = _get_portfolio(r, buyer_id)
            apply_buy(p, price, volume)
            _save_portfolio(r, buyer_id, p)
            _publish_portfolio(r, buyer_id, p)
            logging.info(f"BUY  {volume}@${price:.2f} → {buyer_id[:12]}… cash=${p['cash']:.2f} pos={p['position']}")

        # Process seller portfolio
        if seller_id in KNOWN_USERS:
            p = _get_portfolio(r, seller_id)
            apply_sell(p, price, volume)
            _save_portfolio(r, seller_id, p)
            _publish_portfolio(r, seller_id, p)
            logging.info(f"SELL {volume}@${price:.2f} → {seller_id[:12]}… cash=${p['cash']:.2f} pos={p['position']}")


if __name__ == "__main__":
    try:
        run()
    except KeyboardInterrupt:
        logging.info("Portfolio Service stopped.")
