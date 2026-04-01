"""
Portfolio Service — subscribes to market_updates Pub/Sub and maintains
per-user portfolio state in Redis.

Listens for:
  TRADE    — updates cash + position for buyer and seller (if known users)
  FILLED   — releases the cash hold placed when the order was accepted
  CANCELED — releases the cash hold for the cancelled order

Portfolio Redis key:  portfolio:{user_id}  (Hash)
  cash           float   remaining cash balance
  position       float   net units held (negative = short)
  avg_cost       float   volume-weighted average entry cost
  realized_pnl   float   cumulative realised P&L from closed positions
  held           float   cash reserved for open BUY LIMIT orders

Hold Redis key:  order_hold:{order_id}  (String, JSON)
  {"user_id": "...", "amount": 1500.0}
  Set by the API gateway on BUY LIMIT placement, released here.

The service also publishes PORTFOLIO events back to market_updates so the
broadcaster can forward them to the correct WebSocket client.
"""

import os
import json
import logging
import redis
from decimal import Decimal, ROUND_HALF_UP, InvalidOperation

from prometheus_client import Counter, CollectorRegistry

from metrics_push import PushGatewayPusher
from env_loader import load_backend_env
from log_config import setup_logging

load_backend_env()
setup_logging("portfolio")

REDIS_HOST           = os.getenv('REDIS_HOST', 'localhost')
REDIS_PORT           = int(os.getenv('REDIS_PORT', '6379'))
REDIS_DB             = int(os.getenv('REDIS_DB', '0'))
REDIS_PUBSUB_CHANNEL = os.getenv('REDIS_PUBSUB_CHANNEL', 'market_updates')
STARTING_CAPITAL     = os.getenv('STARTING_CAPITAL', '100000')
METRICS_PUSH_INTERVAL_SEC = float(os.getenv('METRICS_PUSH_INTERVAL_SEC', '10'))


# Portfolio service metrics are exported via Pushgateway.
_REGISTRY = CollectorRegistry()
PORTFOLIO_TRADE_EVENTS_TOTAL = Counter(
    "portfolio_trade_events_total",
    "Number of TRADE events processed by the portfolio service",
    registry=_REGISTRY,
)
PORTFOLIO_FILLED_EVENTS_TOTAL = Counter(
    "portfolio_filled_events_total",
    "Number of FILLED events processed by the portfolio service",
    registry=_REGISTRY,
)
PORTFOLIO_CANCELED_EVENTS_TOTAL = Counter(
    "portfolio_canceled_events_total",
    "Number of CANCELED events processed by the portfolio service",
    registry=_REGISTRY,
)
PORTFOLIO_HOLD_RELEASED_TOTAL = Counter(
    "portfolio_hold_released_total",
    "Number of hold releases completed for known users",
    ["event_type"],
    registry=_REGISTRY,
)
PORTFOLIO_KNOWN_USER_PORTFOLIO_UPDATES_TOTAL = Counter(
    "portfolio_known_user_portfolio_updates_total",
    "Number of portfolio updates applied to known demo users",
    registry=_REGISTRY,
)

KNOWN_USERS = {
    "a1b2c3d4-demo-0001-0000-000000000001",
    "a1b2c3d4-judg-0002-0000-000000000002",
    "a1b2c3d4-bot0-0003-0000-000000000003",
}

def to_decimal(val, default="0") -> Decimal:
    try:
        return Decimal(str(val))
    except (InvalidOperation, TypeError, ValueError):
        return Decimal(default)

def _get_portfolio(r, user_id):
    raw = r.hgetall(f"portfolio:{user_id}")
    if not raw:
        return {"cash": Decimal(STARTING_CAPITAL), "position": Decimal("0"), "avg_cost": Decimal("0"), "realized_pnl": Decimal("0"), "held": Decimal("0")}
    return {
        "cash":         to_decimal(raw.get("cash"), STARTING_CAPITAL),
        "position":     to_decimal(raw.get("position"), "0"),
        "avg_cost":     to_decimal(raw.get("avg_cost"), "0"),
        "realized_pnl": to_decimal(raw.get("realized_pnl"), "0"),
        "held":         to_decimal(raw.get("held"), "0"),
    }


def _save_and_publish_portfolio(r, user_id, p):
    """Pipelined HSET + PUBLISH so Redis sees one round-trip per user update."""
    pipe = r.pipeline()
    pipe.hset(f"portfolio:{user_id}", mapping={
        "cash":         str(p["cash"].quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)),
        "position":     str(p["position"].quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)),
        "avg_cost":     str(p["avg_cost"].quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)),
        "realized_pnl": str(p["realized_pnl"].quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)),
        "held":         str(p["held"].quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)),
    })
    pipe.publish(REDIS_PUBSUB_CHANNEL, json.dumps({
        "event":        "PORTFOLIO",
        "user_id":      user_id,
        "cash":         float(p["cash"].quantize(Decimal("0.01"))),
        "position":     float(p["position"].quantize(Decimal("0.0001"))),
        "avg_cost":     float(p["avg_cost"].quantize(Decimal("0.0001"))),
        "realized_pnl": float(p["realized_pnl"].quantize(Decimal("0.01"))),
        "held":         float(p["held"].quantize(Decimal("0.01"))),
    }))
    pipe.execute()


def _publish_portfolio(r, user_id, p):
    """Publish-only (e.g. after hold release updates hash via HINCRBY)."""
    r.publish(REDIS_PUBSUB_CHANNEL, json.dumps({
        "event":        "PORTFOLIO",
        "user_id":      user_id,
        "cash":         float(p["cash"].quantize(Decimal("0.01"))),
        "position":     float(p["position"].quantize(Decimal("0.0001"))),
        "avg_cost":     float(p["avg_cost"].quantize(Decimal("0.0001"))),
        "realized_pnl": float(p["realized_pnl"].quantize(Decimal("0.01"))),
        "held":         float(p["held"].quantize(Decimal("0.01"))),
    }))


def _release_hold(r, order_id):
    """Read and delete order_hold:{order_id}, return (user_id, amount) or None."""
    hold_key = f"order_hold:{order_id}"
    raw = r.get(hold_key)
    if not raw:
        return None
    r.delete(hold_key)
    try:
        data = json.loads(raw)
        return data["user_id"], to_decimal(data["amount"])
    except (json.JSONDecodeError, KeyError, TypeError, ValueError):
        return None


def apply_buy(p, price: Decimal, qty: Decimal):
    """User buys qty units at price. Handles both long buys and short covers.

    Short-side cash convention (must stay in sync with apply_sell):
    Opening a short debits cash by the full notional per share (sale proceeds are not
    credited to cash—only margin is modeled). Closing a short therefore returns that
    margin plus P&L: per covered share, cash delta is (avg_cost - price) + avg_cost,
    i.e. short_cover_qty * (2 * avg_cost - price). Algebraically equivalent to
    releasing posted margin and settling the short at avg_cost vs cover price.
    """
    old_pos = p["position"]
    new_pos = old_pos + qty
    
    # Calculate how much of this buy is covering a short vs opening a long
    short_cover_qty = min(qty, abs(min(Decimal("0"), old_pos)))
    long_buy_qty = qty - short_cover_qty
    
    # Short cover: margin return (per share avg_cost) + cash P&L (avg_cost - price) per share.
    # Long leg: pay long_buy_qty * price.
    avg = p["avg_cost"]
    cover_return = short_cover_qty * (avg - price) + short_cover_qty * avg
    p["cash"] += cover_return - (long_buy_qty * price)
    
    # Update avg_cost and realized_pnl
    if old_pos >= Decimal("0"):
        # purely adding to a long position
        old_value = p["avg_cost"] * old_pos
        added_value = long_buy_qty * price
        p["avg_cost"] = (old_value + added_value) / new_pos if new_pos != Decimal("0") else Decimal("0")
    else:
        # covering a short position (partially or fully)
        p["realized_pnl"] += (avg - price) * short_cover_qty
        if new_pos > Decimal("0"):
            # reversed from short to long
            p["avg_cost"] = price
        elif new_pos == Decimal("0"):
            p["avg_cost"] = Decimal("0")
            
    p["position"] = new_pos


def apply_sell(p, price: Decimal, qty: Decimal):
    """User sells qty units at price. Handles both long sells and short sells.

    Long: proceeds increase cash. Short: only 100% notional margin is debited from cash
    (no +proceeds); see apply_buy docstring—covers must return 2*avg - price per share.
    """
    old_pos = p["position"]
    new_pos = old_pos - qty
    
    # Calculate how much of this sell is closing a long position vs opening a short
    long_sell_qty = min(qty, max(Decimal("0"), old_pos))
    short_sell_qty = qty - long_sell_qty
    
    # Long sell: receive proceeds. Short sell: debit full notional as margin (no sale credit).
    p["cash"] += (long_sell_qty * price) - (short_sell_qty * price)
    
    # Update avg_cost and realized_pnl
    if old_pos <= Decimal("0"):
        # purely adding to a short position
        old_value = abs(p["avg_cost"] * old_pos)
        added_value = short_sell_qty * price
        p["avg_cost"] = (old_value + added_value) / abs(new_pos) if new_pos != Decimal("0") else Decimal("0")
    else:
        # closing a long position (partially or fully)
        p["realized_pnl"] += (price - p["avg_cost"]) * long_sell_qty
        if new_pos < Decimal("0"):
            # reversed from long to short
            p["avg_cost"] = price
        elif new_pos == Decimal("0"):
            p["avg_cost"] = Decimal("0")
            
    p["position"] = new_pos


def _handle_trade(r, payload):
    price  = to_decimal(payload.get('price', 0))
    volume = to_decimal(payload.get('volume', 0))
    if price <= Decimal("0") or volume <= Decimal("0"):
        logging.warning("Dropped TRADE event — invalid price/volume: %s", payload)
        return

    buyer_id  = payload.get('buyer_id', '')
    seller_id = payload.get('seller_id', '')

    if buyer_id in KNOWN_USERS:
        p = _get_portfolio(r, buyer_id)
        apply_buy(p, price, volume)
        _save_and_publish_portfolio(r, buyer_id, p)
        PORTFOLIO_KNOWN_USER_PORTFOLIO_UPDATES_TOTAL.inc()
        logging.info(f"BUY  {float(volume)}@${float(price):.2f} → {buyer_id[:12]}… cash=${float(p['cash']):.2f} pos={float(p['position'])}")

    if seller_id in KNOWN_USERS:
        p = _get_portfolio(r, seller_id)
        apply_sell(p, price, volume)
        _save_and_publish_portfolio(r, seller_id, p)
        PORTFOLIO_KNOWN_USER_PORTFOLIO_UPDATES_TOTAL.inc()
        logging.info(f"SELL {float(volume)}@${float(price):.2f} → {seller_id[:12]}… cash=${float(p['cash']):.2f} pos={float(p['position'])}")


def _update_order_status(r, order_id, new_status):
    """Update persisted order record status in Redis (if it exists)."""
    order_key = f"order:{order_id}"
    raw = r.get(order_key)
    if not raw:
        return
    try:
        record = json.loads(raw)
        record["status"] = new_status
        ttl = r.ttl(order_key)
        r.set(order_key, json.dumps(record), ex=max(ttl, 3600))
    except (json.JSONDecodeError, TypeError):
        pass


def _handle_hold_release(r, payload, event_type):
    """Release cash hold on FILLED or CANCELED, and update order status."""
    order_id = payload.get('order_id')
    if not order_id:
        return

    new_status = "filled" if event_type == "FILLED" else "canceled"
    _update_order_status(r, order_id, new_status)

    result = _release_hold(r, order_id)
    if not result:
        return

    user_id, amount = result
    if user_id not in KNOWN_USERS:
        return

    pkey = f"portfolio:{user_id}"
    held_now = to_decimal(r.hincrbyfloat(pkey, "held", float(-amount)) or 0)
    if held_now < Decimal("0"):
        r.hset(pkey, "held", "0")

    p = _get_portfolio(r, user_id)
    _publish_portfolio(r, user_id, p)
    PORTFOLIO_HOLD_RELEASED_TOTAL.labels(event_type).inc()
    logging.info(f"{event_type} hold release ${float(amount):.2f} for order {order_id[:12]}… → held=${float(p['held']):.2f}")


def run():
    socket_path = "/var/run/redis/redis.sock"
    if os.path.exists(socket_path):
        r = redis.Redis(unix_socket_path=socket_path, db=REDIS_DB, decode_responses=True)
        logging.info("Portfolio connected to Redis via Unix Domain Socket.")
    else:
        r = redis.Redis(host=REDIS_HOST, port=REDIS_PORT, db=REDIS_DB, decode_responses=True)
    pubsub = r.pubsub()
    pubsub.subscribe(REDIS_PUBSUB_CHANNEL)
    logging.info(f"Subscribed to '{REDIS_PUBSUB_CHANNEL}' — watching TRADE/FILLED/CANCELED events")
    pusher = PushGatewayPusher(
        job="portfolio_service",
        registry=_REGISTRY,
        interval_sec=METRICS_PUSH_INTERVAL_SEC,
    )

    for message in pubsub.listen():
        if message['type'] != 'message':
            continue

        try:
            payload = json.loads(message['data'])
        except (json.JSONDecodeError, TypeError):
            continue

        event = payload.get('event')

        if event == 'TRADE':
            PORTFOLIO_TRADE_EVENTS_TOTAL.inc()
            _handle_trade(r, payload)
        elif event == 'FILLED':
            PORTFOLIO_FILLED_EVENTS_TOTAL.inc()
            _handle_hold_release(r, payload, 'FILLED')
        elif event == 'CANCELED':
            PORTFOLIO_CANCELED_EVENTS_TOTAL.inc()
            _handle_hold_release(r, payload, 'CANCELED')
        pusher.maybe_push()


if __name__ == "__main__":
    try:
        run()
    except KeyboardInterrupt:
        logging.info("Portfolio Service stopped.")