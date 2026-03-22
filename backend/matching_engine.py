import os
import json
import logging
import time
import redis
from collections import deque
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / '.env')

REDIS_HOST           = os.getenv('REDIS_HOST', 'localhost')
REDIS_PORT           = int(os.getenv('REDIS_PORT', '6379'))
REDIS_DB             = int(os.getenv('REDIS_DB', '0'))
REDIS_PUBSUB_CHANNEL = os.getenv('REDIS_PUBSUB_CHANNEL', 'market_updates')
TRADE_HISTORY_CAP    = int(os.getenv('TRADE_HISTORY_CAP', '2000'))
ORDER_BOOK_DEPTH     = int(os.getenv('ORDER_BOOK_DEPTH', '10'))

logging.basicConfig(level=logging.INFO, format="%(asctime)s | ENGINE | %(message)s")

class OrderBook:
    def __init__(self):
        self.bids = {}  
        self.asks = {}  
        self.order_map = {}  
        
        self.redis = redis.Redis(host=REDIS_HOST, port=REDIS_PORT, db=REDIS_DB, decode_responses=True)

    def process_order(self, message):
        """Routes the incoming message."""
        action = message.get("action", "PLACE")
        
        if action == "PLACE":
            self.place_order(message)
        elif action == "CANCEL":
            self.cancel_order(message.get("order_id"))
            self.broadcast_depth() # Update depth chart after cancellation

    def place_order(self, order):
        side = order.get("side")
        order_id = order.get("order_id")
        order_type = order.get("type", "LIMIT") # LIMIT or MARKET
        
        self.order_map[order_id] = order
        
        if side == "BUY":
            self.match_buy(order, order_type)
        elif side == "SELL":
            self.match_sell(order, order_type)
            
        # Broadcast the new state of the order book to the frontend
        self.broadcast_depth()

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
        logging.info(f">>> ORDER FILLED: {order_id} (user={order.get('user_id', 'N/A')}) <<<")

    def cancel_order(self, order_id):
        """O(1) Lazy Deletion."""
        if order_id in self.order_map:
            self.order_map[order_id]['status'] = "CANCELED"
            del self.order_map[order_id]
            logging.info(f"Order {order_id} flagged as CANCELED.")
            self.redis.publish(REDIS_PUBSUB_CHANNEL, json.dumps({"event": "CANCELED", "order_id": order_id}))
        else:
            logging.warning(f"Cancel failed: Order {order_id} not found or already executed.")

    def match_buy(self, buy_order, order_type):
        remaining_qty = buy_order['qty']
        # Market orders have infinite willingness to pay
        buy_price = buy_order.get('price', float('inf')) if order_type == "MARKET" else buy_order['price']

        available_ask_prices = sorted(self.asks.keys())

        for ask_price in available_ask_prices:
            # For Limit orders, stop if the ask is too expensive
            if order_type == "LIMIT" and ask_price > buy_price:
                break 
            if remaining_qty <= 0:
                break

            ask_queue = self.asks[ask_price]
            stp_skipped = []

            while ask_queue and remaining_qty > 0:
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

                trade_qty = min(remaining_qty, oldest_ask['qty'])

                self.execute_trade(
                    ask_price, trade_qty,
                    buyer_id=buy_order.get('user_id'),
                    seller_id=oldest_ask.get('user_id'),
                )

                remaining_qty -= trade_qty
                oldest_ask['qty'] -= trade_qty

                if oldest_ask['qty'] == 0:
                    completed_ask = ask_queue.popleft()
                    ask_id = completed_ask.get('order_id')
                    if ask_id and ask_id in self.order_map:
                        del self.order_map[ask_id]
                    self._publish_filled(completed_ask)

            # Restore skipped orders at front of queue preserving time priority
            for o in reversed(stp_skipped):
                ask_queue.appendleft(o)

            if not ask_queue:
                del self.asks[ask_price]

        taker_filled = buy_order['qty'] - remaining_qty
        if taker_filled > 0:
            if remaining_qty == 0:
                self._publish_filled(buy_order)
            elif order_type == "MARKET":
                self._publish_filled(buy_order)

        # Only add to the book if it's a Limit Order with remaining qty
        if remaining_qty > 0:
            if order_type == "LIMIT":
                buy_order['qty'] = remaining_qty
                if buy_price not in self.bids:
                    self.bids[buy_price] = deque()
                self.bids[buy_price].append(buy_order)
            else:
                logging.info(f"Market Buy partially filled. Remaining {remaining_qty} canceled.")

    def match_sell(self, sell_order, order_type):
        remaining_qty = sell_order['qty']
        # Market orders have zero minimum price
        sell_price = sell_order.get('price', 0.0) if order_type == "MARKET" else sell_order['price']

        available_bid_prices = sorted(self.bids.keys(), reverse=True)

        for bid_price in available_bid_prices:
            if order_type == "LIMIT" and bid_price < sell_price:
                break
            if remaining_qty <= 0:
                break

            bid_queue = self.bids[bid_price]
            stp_skipped = []

            while bid_queue and remaining_qty > 0:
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

                trade_qty = min(remaining_qty, oldest_bid['qty'])

                self.execute_trade(
                    bid_price, trade_qty,
                    buyer_id=oldest_bid.get('user_id'),
                    seller_id=sell_order.get('user_id'),
                )

                remaining_qty -= trade_qty
                oldest_bid['qty'] -= trade_qty

                if oldest_bid['qty'] == 0:
                    completed_bid = bid_queue.popleft()
                    bid_id = completed_bid.get('order_id')
                    if bid_id and bid_id in self.order_map:
                        del self.order_map[bid_id]
                    self._publish_filled(completed_bid)

            # Restore skipped orders at front of queue preserving time priority
            for o in reversed(stp_skipped):
                bid_queue.appendleft(o)

            if not bid_queue:
                del self.bids[bid_price]

        taker_filled = sell_order['qty'] - remaining_qty
        if taker_filled > 0:
            if remaining_qty == 0:
                self._publish_filled(sell_order)
            elif order_type == "MARKET":
                self._publish_filled(sell_order)

        # Only add to the book if it's a Limit Order with remaining qty
        if remaining_qty > 0:
            if order_type == "LIMIT":
                sell_order['qty'] = remaining_qty
                if sell_price not in self.asks:
                    self.asks[sell_price] = deque()
                self.asks[sell_price].append(sell_order)
            else:
                logging.info(f"Market Sell partially filled. Remaining {remaining_qty} canceled.")

    def execute_trade(self, price, qty, buyer_id=None, seller_id=None):
        ts = time.time()
        trade_event = {
            "event":     "TRADE",
            "price":     price,
            "volume":    qty,
            "buyer_id":  buyer_id or "",
            "seller_id": seller_id or "",
            "ts":        ts,
        }
        logging.info(f">>> TRADE EXECUTED: {qty} @ ${price} <<<")

        self.redis.publish(REDIS_PUBSUB_CHANNEL, json.dumps(trade_event))

        self.redis.lpush('trade_history', json.dumps({"price": price, "volume": qty, "ts": ts}))
        self.redis.ltrim('trade_history', 0, TRADE_HISTORY_CAP - 1)

    def broadcast_depth(self):
        """FIX 3: Aggregates the top 10 levels and broadcasts them for the UI."""
        bids_depth = []
        for price in sorted(self.bids.keys(), reverse=True)[:ORDER_BOOK_DEPTH]:
            total_qty = sum(order['qty'] for order in self.bids[price] if order.get('status') != "CANCELED")
            if total_qty > 0:
                bids_depth.append([price, total_qty])

        asks_depth = []
        for price in sorted(self.asks.keys())[:ORDER_BOOK_DEPTH]:
            total_qty = sum(order['qty'] for order in self.asks[price] if order.get('status') != "CANCELED")
            if total_qty > 0:
                asks_depth.append([price, total_qty])

        depth_event = {
            "event": "DEPTH",
            "bids": bids_depth,
            "asks": asks_depth
        }
        self.redis.publish(REDIS_PUBSUB_CHANNEL, json.dumps(depth_event))

    def run(self):
        logging.info("Matching Engine running. Awaiting strictly prioritized orders...")
        try:
            while True:
                queue_name, message_json = self.redis.blpop('incoming_orders')
                self.process_order(json.loads(message_json))
        except KeyboardInterrupt:
            logging.info("Matching Engine stopped manually.")

if __name__ == "__main__":
    engine = OrderBook()
    engine.run()