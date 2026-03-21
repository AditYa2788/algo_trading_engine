import uuid
import numpy as np
import time
import logging
import random
import redis
import json

# Configure standard logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S"
)

class SyntheticMarketGenerator:
    def __init__(self, symbol, initial_price=100.0, mu=0.0001, sigma=0.001):
        self.symbol = symbol
        self.S_t = initial_price
        self.mu = mu
        self.sigma = sigma
        
        # 1. Initialize Redis Connection
        try:
            # decode_responses=True ensures we get strings back instead of bytes
            self.redis_client = redis.Redis(host='localhost', port=6379, db=0, decode_responses=True)
            self.redis_client.ping()
            logging.info("Successfully connected to local Redis server.")
        except redis.ConnectionError:
            logging.error("CRITICAL: Could not connect to Redis. Is the server running?")
            exit(1)

    def calculate_next_price(self, dt=1):
        Z = np.random.standard_normal()
        drift = (self.mu - (self.sigma ** 2) / 2) * dt
        diffusion = self.sigma * np.sqrt(dt) * Z
        self.S_t = self.S_t * np.exp(drift + diffusion)
        return self.S_t

    def generate_orders(self, base_price, num_orders=3):
        orders = []
        for _ in range(num_orders):
            # BUY orders priced above base so they cross resting asks and execute
            bid_price = round(base_price * (1 + random.uniform(0.0001, 0.001)), 2)
            bid_qty = random.randint(1, 100)
            orders.append({
                "order_id": str(uuid.uuid4()),
                "symbol": self.symbol,
                "side": "BUY",
                "price": bid_price,
                "qty": bid_qty,
                "timestamp": time.time(),
                "status": "ACTIVE"
            })

            # SELL orders priced below base so they cross resting bids and execute
            ask_price = round(base_price * (1 - random.uniform(0.0001, 0.001)), 2)
            ask_qty = random.randint(1, 100)
            orders.append({
                "order_id": str(uuid.uuid4()),
                "symbol": self.symbol,
                "side": "SELL",
                "price": ask_price,
                "qty": ask_qty,
                "timestamp": time.time(),
                "status": "ACTIVE"
            })
        
        return orders

    def run(self):
        logging.info(f"Starting Synthetic Market Generator for {self.symbol}...")
        
        try:
            while True:
                current_price = self.calculate_next_price(dt=1)
                new_orders = self.generate_orders(current_price, num_orders=random.randint(2, 6))
                
                # 2. Push Orders to Redis Queue
                for order in new_orders:
                    # Serialize the dictionary to a JSON string
                    order_json = json.dumps(order)
                    
                    # Push to the right side of the 'incoming_orders' list
                    self.redis_client.rpush('incoming_orders', order_json)
                    
                    if order['side'] == 'BUY':
                        logging.info(f"[BID PUSHED] -> {order['qty']} @ ${order['price']:.2f}")
                    else:
                        logging.warning(f"[ASK PUSHED] -> {order['qty']} @ ${order['price']:.2f}")
                
                time.sleep(0.1)
                
        except KeyboardInterrupt:
            logging.info("Market Generator stopped manually.")

if __name__ == "__main__":
    generator = SyntheticMarketGenerator("SYNTH", 150.0, 0.00005, 0.0015)
    generator.run()