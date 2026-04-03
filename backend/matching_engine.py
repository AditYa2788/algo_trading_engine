import os
import json
import logging
import math
import random
import time
import redis
import heapq
from collections import deque
from decimal import Decimal, ROUND_HALF_UP

from prometheus_client import CollectorRegistry, Counter, Gauge, Histogram

from metrics_push import PushGatewayPusher
from env_loader import load_backend_env
from log_config import setup_logging

load_backend_env()
setup_logging("engine")

REDIS_HOST           = os.getenv('REDIS_HOST', 'localhost')
REDIS_PORT           = int(os.getenv('REDIS_PORT', '6379'))
REDIS_DB             = int(os.getenv('REDIS_DB', '0'))
REDIS_PUBSUB_CHANNEL = os.getenv('REDIS_PUBSUB_CHANNEL', 'market_updates')
TRADE_HISTORY_CAP    = int(os.getenv('TRADE_HISTORY_CAP', '2000'))
ORDER_BOOK_DEPTH     = int(os.getenv('ORDER_BOOK_DEPTH', '10'))
METRICS_PUSH_INTERVAL_SEC = float(os.getenv('METRICS_PUSH_INTERVAL_SEC', '10'))
BLPOP_TIMEOUT_SEC = float(os.getenv('BLPOP_TIMEOUT_SEC', '1'))
DEPTH_THROTTLE_S  = float(os.getenv('DEPTH_THROTTLE_S', '0.1'))  # max 10 depth broadcasts/sec
ORDER_TTL_S       = float(os.getenv('ORDER_TTL_S', '60.0'))       # synthetic resting orders (no user_id)
USER_ORDER_TTL_S  = float(os.getenv('USER_ORDER_TTL_S', '86400.0'))  # logged-in users: default 24h
SWEEP_INTERVAL_S  = float(os.getenv('SWEEP_INTERVAL_S', '5.0'))   # how often to run the TTL sweep

# Synthetic TTL backlog: each sweep removes a random fraction of expired synth quotes (rest stay on book
# for the next sweep). Scales with load — no fixed N per sweep.
SYNTH_TTL_PURGE_FRACTION_MIN = 0.22
SYNTH_TTL_PURGE_FRACTION_MAX = 0.45

# Decimal matching: epsilon for "no remainder", plus fixed precision so fills sum to order qty and
# portfolio_service (Decimal(str(volume))) stays consistent with published TRADE events.
QTY_EPS_DEC = Decimal("1e-8")
QTY_QUANT = Decimal("1e-8")
PRICE_QUANT = Decimal("0.01")


def _dec_qty(x) -> Decimal:
    if x is None:
        return Decimal("0")
    return Decimal(str(x)).quantize(QTY_QUANT, rounding=ROUND_HALF_UP)


def _float_qty(d: Decimal) -> float:
    return float(d)


def _dec_price(x) -> Decimal:
    if x is None:
        return Decimal("0")
    return Decimal(str(x)).quantize(PRICE_QUANT, rounding=ROUND_HALF_UP)


def _float_price(d: Decimal) -> float:
    return float(d)


def _qty_done(d: Decimal) -> bool:
    return d <= QTY_EPS_DEC


# Matching engine metrics are exported via Pushgateway (no HTTP server in this process).
_REGISTRY = CollectorRegistry()

ENGINE_INCOMING_ORDERS_TOTAL = Counter(
    "engine_incoming_orders_total",
    "Incoming order messages processed by the matching engine",
    ["action"],
    registry=_REGISTRY,
)
ENGINE_TRADES_EXECUTED_TOTAL = Counter(
    "engine_trades_executed_total",
    "Number of individual trades executed by the matching engine",
    registry=_REGISTRY,
)
ENGINE_FILLS_PUBLISHED_TOTAL = Counter(
    "engine_fills_published_total",
    "Number of FILLED events published by the matching engine",
    registry=_REGISTRY,
)
ENGINE_CANCELLATIONS_TOTAL = Counter(
    "engine_cancellations_total",
    "Number of cancel actions processed by the matching engine",
    registry=_REGISTRY,
)
ENGINE_DEPTH_BROADCAST_TOTAL = Counter(
    "engine_depth_broadcast_total",
    "Number of DEPTH broadcasts published to Redis",
    registry=_REGISTRY,
)
ENGINE_MARKET_REMAINDER_RESTING_TOTAL = Counter(
    "engine_market_remainder_resting_total",
    "Number of protected MARKET orders that ended up resting on the book",
    ["side"],
    registry=_REGISTRY,
)
ENGINE_EXECUTE_TRADE_DURATION_SECONDS = Histogram(
    "engine_execute_trade_duration_seconds",
    "Time spent executing/publishing a single trade",
    buckets=(0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 2, 5),
    registry=_REGISTRY,
)

ENGINE_ORDER_MAP_SIZE = Gauge(
    "engine_order_map_size",
    "Number of active orders tracked in memory by the engine",
    registry=_REGISTRY,
)
ENGINE_TTL_SWEEPS_TOTAL = Counter(
    "engine_ttl_sweeps_total",
    "Number of TTL sweep passes run by the matching engine",
    registry=_REGISTRY,
)
ENGINE_TTL_PURGED_TOTAL = Counter(
    "engine_ttl_purged_total",
    "Orders removed by the TTL sweep",
    registry=_REGISTRY,
)
ENGINE_BID_LEVELS = Gauge(
    "engine_bid_levels",
    "Number of bid price levels included in the latest DEPTH broadcast",
    registry=_REGISTRY,
)
ENGINE_ASK_LEVELS = Gauge(
    "engine_ask_levels",
    "Number of ask price levels included in the latest DEPTH broadcast",
    registry=_REGISTRY,
)

class OrderBook:
    def __init__(self):
        self.bids = {}
        self.asks = {}
        self.order_map = {}
        # Running qty totals per price level, maintained incrementally on every
        # add / fill / cancel so broadcast_depth() never needs to scan order deques.
        self.bid_qty = {}  # price -> total resting bid qty
        self.ask_qty = {}  # price -> total resting ask qty
        self._last_depth_ts = 0.0  # monotonic timestamp of the last depth broadcast

        socket_path = "/var/run/redis/redis.sock"
        if os.path.exists(socket_path):
            self.redis = redis.Redis(unix_socket_path=socket_path, db=REDIS_DB, decode_responses=True)
            logging.info("Engine connected to Redis via Unix Domain Socket.")
        else:
            self.redis = redis.Redis(host=REDIS_HOST, port=REDIS_PORT, db=REDIS_DB, decode_responses=True)

    def _add_qty(self, side, price, qty):
        """Increment the running qty total when an order rests on the book."""
        if side == 'BID':
            self.bid_qty[price] = self.bid_qty.get(price, 0.0) + qty
        else:
            self.ask_qty[price] = self.ask_qty.get(price, 0.0) + qty

    def _sub_qty(self, side, price, qty):
        """Decrement the running qty total on a fill or cancel; drop the key when the level empties."""
        if side == 'BID':
            new = self.bid_qty.get(price, 0.0) - qty
            if new <= 1e-9:
                self.bid_qty.pop(price, None)
            else:
                self.bid_qty[price] = new
        else:
            new = self.ask_qty.get(price, 0.0) - qty
            if new <= 1e-9:
                self.ask_qty.pop(price, None)
            else:
                self.ask_qty[price] = new

    def process_order(self, message):
        """Routes the incoming message."""
        action = message.get("action", "PLACE")
        ENGINE_INCOMING_ORDERS_TOTAL.labels(action).inc()
        
        if action == "PLACE":
            self.place_order(message)
        elif action == "CANCEL":
            self.cancel_order(message.get("order_id"))
            self._maybe_broadcast_depth()

    def place_order(self, order):
        side = order.get("side")
        order_id = order.get("order_id")
        order_type = order.get("type", "LIMIT") # LIMIT or MARKET
        
        self.order_map[order_id] = order
        ENGINE_ORDER_MAP_SIZE.set(len(self.order_map))
        
        order["qty"] = _float_qty(_dec_qty(order.get("qty", 0)))
        if order.get("price") is not None:
            order["price"] = _float_price(_dec_price(order["price"]))

        if side == "BUY":
            self.match_buy(order, order_type)
        elif side == "SELL":
            self.match_sell(order, order_type)
            
        # Broadcast the new state of the order book to the frontend (throttled)
        self._maybe_broadcast_depth()

    def _publish_filled(self, order):
        """Publish a FILLED event with enough metadata for portfolio computation."""
        if not order:
            return
        order_id = order.get('order_id')
        if not order_id:
            return
        self.redis.publish(REDIS_PUBSUB_CHANNEL, json.dumps({
            "event":    "FILLED",
            "order_id": order_id,
            "user_id":  order.get('user_id', ''),
            "side":     order.get('side', ''),
        }))
        ENGINE_FILLS_PUBLISHED_TOTAL.inc()
        logging.info(f">>> ORDER FILLED: {order_id} (user={order.get('user_id', 'N/A')}) <<<")

    def cancel_order(self, order_id):
        """O(1) Lazy Deletion. Uses order['qty'] (remaining size), so partial fills are respected."""
        if order_id in self.order_map:
            order = self.order_map[order_id]
            order['status'] = "CANCELED"
            # Deduct the canceled order's remaining qty from the running level total
            # immediately so broadcast_depth() reflects the cancellation right away.
            price = order.get('price')
            side = 'BID' if order.get('side') == 'BUY' else 'ASK'
            if price is not None:
                self._sub_qty(side, price, _float_qty(_dec_qty(order.get("qty", 0))))
            del self.order_map[order_id]
            ENGINE_CANCELLATIONS_TOTAL.inc()
            ENGINE_ORDER_MAP_SIZE.set(len(self.order_map))
            logging.info(f"Order {order_id} flagged as CANCELED.")
            self.redis.publish(REDIS_PUBSUB_CHANNEL, json.dumps({"event": "CANCELED", "order_id": order_id}))
        else:
            # Demoted from warning to debug to prevent I/O blocking from generator spam
            logging.debug(f"Cancel ignored: Order {order_id} not found or already executed.")
    def match_buy(self, buy_order, order_type):
        remaining_qty = buy_order['qty']
        available_ask_prices = sorted(self.asks.keys())

        if order_type == "MARKET":
            if not available_ask_prices:
                oid = buy_order.get("order_id")
                logging.warning(
                    "Market Buy %s canceled: Book empty, cannot calculate protection price.",
                    oid,
                )
                if oid and oid in self.order_map:
                    del self.order_map[oid]
                    ENGINE_ORDER_MAP_SIZE.set(len(self.order_map))
                if oid:
                    self.redis.publish(
                        REDIS_PUBSUB_CHANNEL,
                        json.dumps({"event": "CANCELED", "order_id": oid}),
                    )
                return
            # Slippage Protection: Use gateway's submitted cap, or fallback to 5% worse than best ask
            best_ask = available_ask_prices[0]
            buy_price = buy_order.get('price')
            if not buy_price:
                buy_price = round(best_ask * 1.05, 2)
            buy_order['price'] = _float_price(_dec_price(buy_price))
            buy_price = buy_order['price']
        else:
            buy_price = buy_order['price']

        orig_qty = _dec_qty(buy_order['qty'])
        remaining_qty = orig_qty

        for ask_price in available_ask_prices:
            # For both Limit and protected Market orders, stop if the ask is too expensive
            if ask_price > buy_price:
                break
            if _qty_done(remaining_qty):
                break

            ask_queue = self.asks[ask_price]
            stp_skipped = []

            while ask_queue and not _qty_done(remaining_qty):
                oldest_ask = ask_queue[0]

                if oldest_ask.get('status') == "CANCELED":
                    ask_queue.popleft()
                    continue

                # Self-trade prevention: temporarily remove and skip maker orders
                # from the same user; restore them after this price level is done.
                if oldest_ask.get('user_id') and oldest_ask.get('user_id') == buy_order.get('user_id'):
                    stp_skipped.append(ask_queue.popleft())
                    logging.info(f"STP: skipped self-trade ask {stp_skipped[-1].get('order_id')}")
                    continue

                maker_qty = _dec_qty(oldest_ask['qty'])
                if _qty_done(maker_qty):
                    ask_queue.popleft()
                    continue

                trade_qty = min(remaining_qty, maker_qty)
                if _qty_done(trade_qty):
                    break

                trade_f = _float_qty(trade_qty)
                self.execute_trade(
                    ask_price, trade_f,
                    buyer_id=buy_order.get('user_id'),
                    seller_id=oldest_ask.get('user_id'),
                    taker_side="BUY",
                )

                remaining_qty -= trade_qty
                new_maker = maker_qty - trade_qty
                oldest_ask['qty'] = _float_qty(new_maker)
                self._sub_qty('ASK', ask_price, trade_f)

                if _qty_done(new_maker):
                    completed_ask = ask_queue.popleft()
                    ask_id = completed_ask.get('order_id')
                    if ask_id and ask_id in self.order_map:
                        del self.order_map[ask_id]
                        ENGINE_ORDER_MAP_SIZE.set(len(self.order_map))
                    self._publish_filled(completed_ask)

            # Restore skipped makers at the front in original FIFO order. stp_skipped lists
            # popleft order (oldest first); appendleft prepends each before the current front,
            # so we must iterate newest-first (reversed) so the oldest skipped ends up leftmost.
            for o in reversed(stp_skipped):
                ask_queue.appendleft(o)

            if not ask_queue:
                del self.asks[ask_price]
                self.ask_qty.pop(ask_price, None)

        taker_filled = orig_qty - remaining_qty
        if taker_filled > QTY_EPS_DEC:
            if _qty_done(remaining_qty):
                self._publish_filled(buy_order)
                buy_id = buy_order.get('order_id')
                if buy_id and buy_id in self.order_map:
                    del self.order_map[buy_id]
                    ENGINE_ORDER_MAP_SIZE.set(len(self.order_map))

        # Add to the book if there is remaining qty (applies to both LIMIT and protected MARKET)
        if not _qty_done(remaining_qty):
            buy_order['qty'] = _float_qty(remaining_qty)
            if buy_price not in self.bids:
                self.bids[buy_price] = deque()
            self.bids[buy_price].append(buy_order)
            self._add_qty('BID', buy_price, _float_qty(remaining_qty))

            if order_type == "MARKET":
                logging.info(f"Market Buy hit slippage protection. Converted to LIMIT at ${buy_price:.2f}. Remaining {_float_qty(remaining_qty)} resting.")
                ENGINE_MARKET_REMAINDER_RESTING_TOTAL.labels(side=buy_order.get("side", "BUY")).inc()

    def match_sell(self, sell_order, order_type):
        available_bid_prices = sorted(self.bids.keys(), reverse=True)

        if order_type == "MARKET":
            if not available_bid_prices:
                oid = sell_order.get("order_id")
                logging.warning(
                    "Market Sell %s canceled: Book empty, cannot calculate protection price.",
                    oid,
                )
                if oid and oid in self.order_map:
                    del self.order_map[oid]
                    ENGINE_ORDER_MAP_SIZE.set(len(self.order_map))
                if oid:
                    self.redis.publish(
                        REDIS_PUBSUB_CHANNEL,
                        json.dumps({"event": "CANCELED", "order_id": oid}),
                    )
                return
            # Slippage Protection: Use gateway's submitted cap, or fallback to 5% worse than best bid
            best_bid = available_bid_prices[0]
            sell_price = sell_order.get('price')
            if not sell_price:
                sell_price = round(best_bid * 0.95, 2)
            sell_order['price'] = _float_price(_dec_price(sell_price))
            sell_price = sell_order['price']
        else:
            sell_price = sell_order['price']

        orig_qty = _dec_qty(sell_order['qty'])
        remaining_qty = orig_qty

        for bid_price in available_bid_prices:
            # For both Limit and protected Market orders, stop if the bid is too low
            if bid_price < sell_price:
                break
            if _qty_done(remaining_qty):
                break

            bid_queue = self.bids[bid_price]
            stp_skipped = []

            while bid_queue and not _qty_done(remaining_qty):
                oldest_bid = bid_queue[0]

                if oldest_bid.get('status') == "CANCELED":
                    bid_queue.popleft()
                    continue

                # Self-trade prevention: temporarily remove and skip maker orders
                # from the same user; restore them after this price level is done.
                if oldest_bid.get('user_id') and oldest_bid.get('user_id') == sell_order.get('user_id'):
                    stp_skipped.append(bid_queue.popleft())
                    logging.info(f"STP: skipped self-trade bid {stp_skipped[-1].get('order_id')}")
                    continue

                maker_qty = _dec_qty(oldest_bid['qty'])
                if _qty_done(maker_qty):
                    bid_queue.popleft()
                    continue

                trade_qty = min(remaining_qty, maker_qty)
                if _qty_done(trade_qty):
                    break

                trade_f = _float_qty(trade_qty)
                self.execute_trade(
                    bid_price, trade_f,
                    buyer_id=oldest_bid.get('user_id'),
                    seller_id=sell_order.get('user_id'),
                    taker_side="SELL",
                )

                remaining_qty -= trade_qty
                new_maker = maker_qty - trade_qty
                oldest_bid['qty'] = _float_qty(new_maker)
                self._sub_qty('BID', bid_price, trade_f)

                if _qty_done(new_maker):
                    completed_bid = bid_queue.popleft()
                    bid_id = completed_bid.get('order_id')
                    if bid_id and bid_id in self.order_map:
                        del self.order_map[bid_id]
                        ENGINE_ORDER_MAP_SIZE.set(len(self.order_map))
                    self._publish_filled(completed_bid)

            # Restore skipped makers at the front in original FIFO order. stp_skipped lists
            # popleft order (oldest first); appendleft prepends each before the current front,
            # so we must iterate newest-first (reversed) so the oldest skipped ends up leftmost.
            for o in reversed(stp_skipped):
                bid_queue.appendleft(o)

            if not bid_queue:
                del self.bids[bid_price]
                self.bid_qty.pop(bid_price, None)

        taker_filled = orig_qty - remaining_qty
        if taker_filled > QTY_EPS_DEC:
            if _qty_done(remaining_qty):
                self._publish_filled(sell_order)
                sell_id = sell_order.get('order_id')
                if sell_id and sell_id in self.order_map:
                    del self.order_map[sell_id]
                    ENGINE_ORDER_MAP_SIZE.set(len(self.order_map))

        # Add to the book if there is remaining qty (applies to both LIMIT and protected MARKET)
        if not _qty_done(remaining_qty):
            sell_order['qty'] = _float_qty(remaining_qty)
            if sell_price not in self.asks:
                self.asks[sell_price] = deque()
            self.asks[sell_price].append(sell_order)
            self._add_qty('ASK', sell_price, _float_qty(remaining_qty))

            if order_type == "MARKET":
                logging.info(f"Market Sell hit slippage protection. Converted to LIMIT at ${sell_price:.2f}. Remaining {_float_qty(remaining_qty)} resting.")
                ENGINE_MARKET_REMAINDER_RESTING_TOTAL.labels(side=sell_order.get("side", "SELL")).inc()

    def execute_trade(self, price, qty, buyer_id=None, seller_id=None, taker_side=None):
        start = time.monotonic()
        ts = time.time()
        wire_price = _float_price(_dec_price(price))
        wire_qty = _float_qty(_dec_qty(qty))
        side = taker_side if taker_side in ("BUY", "SELL") else "BUY"
        trade_event = {
            "event":      "TRADE",
            "price":      wire_price,
            "volume":     wire_qty,
            "buyer_id":   buyer_id or "",
            "seller_id":  seller_id or "",
            "ts":         ts,
            "taker_side": side,
        }
        logging.info(f">>> TRADE EXECUTED: {wire_qty} @ ${wire_price} <<<")

        ENGINE_TRADES_EXECUTED_TOTAL.inc()
        pipe = self.redis.pipeline()
        pipe.publish(REDIS_PUBSUB_CHANNEL, json.dumps(trade_event))
        pipe.lpush(
            'trade_history',
            json.dumps({"price": wire_price, "volume": wire_qty, "ts": ts, "taker_side": side}),
        )
        pipe.ltrim('trade_history', 0, TRADE_HISTORY_CAP - 1)
        pipe.execute()
        ENGINE_EXECUTE_TRADE_DURATION_SECONDS.observe(time.monotonic() - start)

    def _maybe_broadcast_depth(self):
        """Throttled wrapper — publishes at most 1 depth snapshot per DEPTH_THROTTLE_S seconds."""
        now = time.monotonic()
        if now - self._last_depth_ts >= DEPTH_THROTTLE_S:
            self._last_depth_ts = now
            self.broadcast_depth()

    def broadcast_depth(self):
        """O(N log K) depth snapshot: heaps extract top K bid/ask levels without full sorts."""
        top_bids = heapq.nlargest(ORDER_BOOK_DEPTH, self.bid_qty.keys())
        bids_depth = [[price, self.bid_qty[price]] for price in top_bids]

        top_asks = heapq.nsmallest(ORDER_BOOK_DEPTH, self.ask_qty.keys())
        asks_depth = [[price, self.ask_qty[price]] for price in top_asks]

        depth_event = {
            "event": "DEPTH",
            "bids": bids_depth,
            "asks": asks_depth,
        }
        self.redis.publish(REDIS_PUBSUB_CHANNEL, json.dumps(depth_event))
        ENGINE_DEPTH_BROADCAST_TOTAL.inc()
        ENGINE_BID_LEVELS.set(len(bids_depth))
        ENGINE_ASK_LEVELS.set(len(asks_depth))

    def _prune_book(self):
        """
        Unified Garbage Collection & TTL Sweep.
        Clears canceled "ghost" rows still sitting in price queues, and expires
        resting orders by age: synthetic (no user_id) use ORDER_TTL_S; API
        user orders use USER_ORDER_TTL_S (default 24h).

        Expired **synthetic** orders are not all purged at once: each sweep removes a random
        fraction of the TTL backlog and leaves the rest on the book until the next sweep
        (fractions are fixed in code; scales with how many quotes expired).
        """
        now = time.time()
        purged_ttl = 0
        pruned_ghosts = 0
        synth_expired = []  # (order, price, book_side) book_side is "BID" | "ASK"

        def clean_side(book, side_qty, book_side):
            nonlocal purged_ttl, pruned_ghosts
            empty_levels = []

            for price, dq in list(book.items()):
                active_orders = []
                for order in dq:
                    oid = order.get('order_id')

                    is_canceled = order.get('status') == "CANCELED" or oid not in self.order_map
                    ttl_limit = USER_ORDER_TTL_S if order.get("user_id") else ORDER_TTL_S
                    is_expired = (now - order.get('timestamp', now)) > ttl_limit

                    if is_canceled:
                        pruned_ghosts += 1
                    elif is_expired:
                        if order.get("user_id"):
                            purged_ttl += 1
                            if oid in self.order_map:
                                del self.order_map[oid]
                            self.redis.publish(
                                REDIS_PUBSUB_CHANNEL,
                                json.dumps({"event": "CANCELED", "order_id": oid}),
                            )
                        else:
                            rest_qty = _float_qty(_dec_qty(order.get("qty", 0)))
                            self._sub_qty(book_side, price, rest_qty)
                            synth_expired.append((order, price, book_side))
                    else:
                        active_orders.append(order)

                if not active_orders:
                    empty_levels.append(price)
                else:
                    book[price] = deque(active_orders)

            for price in empty_levels:
                del book[price]
                side_qty.pop(price, None)

        clean_side(self.bids, self.bid_qty, "BID")
        clean_side(self.asks, self.ask_qty, "ASK")

        n_synth = len(synth_expired)
        if n_synth > 0:
            random.shuffle(synth_expired)
            lo = min(SYNTH_TTL_PURGE_FRACTION_MIN, SYNTH_TTL_PURGE_FRACTION_MAX)
            hi = max(SYNTH_TTL_PURGE_FRACTION_MIN, SYNTH_TTL_PURGE_FRACTION_MAX)
            frac = random.uniform(lo, hi)
            take = min(n_synth, max(1, int(math.ceil(n_synth * frac))))

            for i in range(take):
                order, _, _ = synth_expired[i]
                oid = order.get("order_id")
                purged_ttl += 1
                if oid in self.order_map:
                    del self.order_map[oid]
                self.redis.publish(
                    REDIS_PUBSUB_CHANNEL,
                    json.dumps({"event": "CANCELED", "order_id": oid}),
                )

            for i in range(take, n_synth):
                order, price, book_side = synth_expired[i]
                rest_qty = _float_qty(_dec_qty(order.get("qty", 0)))
                dest = self.bids if book_side == "BID" else self.asks
                if price not in dest:
                    dest[price] = deque()
                dest[price].append(order)
                self._add_qty(book_side, price, rest_qty)

        ENGINE_ORDER_MAP_SIZE.set(len(self.order_map))

        if purged_ttl > 0 or pruned_ghosts > 0:
            ENGINE_TTL_PURGED_TOTAL.inc(purged_ttl)
            logging.info(f"Book Prune: Removed {purged_ttl} expired TTL orders and {pruned_ghosts} canceled ghost orders.")
            self._maybe_broadcast_depth()

        ENGINE_TTL_SWEEPS_TOTAL.inc()

    def run(self):
        logging.info("Matching Engine running. Awaiting strictly prioritized orders...")
        pusher = PushGatewayPusher(
            job="matching_engine",
            registry=_REGISTRY,
            interval_sec=METRICS_PUSH_INTERVAL_SEC,
        )
        blpop_timeout = max(1, int(BLPOP_TIMEOUT_SEC))
        _last_sweep = 0.0
        try:
            while True:
                result = self.redis.blpop("incoming_orders", timeout=blpop_timeout)
                if result:
                    _, message_json = result
                    self.process_order(json.loads(message_json))

                now = time.monotonic()
                if now - _last_sweep >= SWEEP_INTERVAL_S:
                    self._prune_book()
                    _last_sweep = now

                pusher.maybe_push()
        except KeyboardInterrupt:
            logging.info("Matching Engine stopped manually.")

if __name__ == "__main__":
    engine = OrderBook()
    engine.run()