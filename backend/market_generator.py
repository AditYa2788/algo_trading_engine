import os
import uuid
import numpy as np
import time
import logging
import random
import redis
import json
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / '.env')

REDIS_HOST           = os.getenv('REDIS_HOST', 'localhost')
REDIS_PORT           = int(os.getenv('REDIS_PORT', '6379'))
REDIS_DB             = int(os.getenv('REDIS_DB', '0'))
DEFAULT_SYMBOL       = os.getenv('DEFAULT_SYMBOL', 'SYNTH')
MARKET_INITIAL_PRICE = float(os.getenv('MARKET_INITIAL_PRICE', '150.0'))
MARKET_MU            = float(os.getenv('MARKET_MU', '0.00005'))
MARKET_SIGMA         = float(os.getenv('MARKET_SIGMA', '0.0015'))
MARKET_TICK_S        = float(os.getenv('MARKET_TICK_S', '0.1'))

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
        self.S_bar = initial_price # Baseline price for mean reversion
        self.theta = 0.0005        # Speed of mean reversion
        self.sigma = sigma
        
        try:
            self.redis_client = redis.Redis(host=REDIS_HOST, port=REDIS_PORT, db=REDIS_DB, decode_responses=True)
            self.redis_client.ping()
            logging.info("Successfully connected to local Redis server.")
        except redis.ConnectionError:
            logging.error("CRITICAL: Could not connect to Redis. Is the server running?")
            exit(1)

    def calculate_next_price(self, dt=1):
        # 1. Mean Reversion Logic: mu_t = theta * (S_bar - S_t)
        dynamic_mu = self.theta * (self.S_bar - self.S_t)
        
        Z = np.random.standard_normal()
        drift = (dynamic_mu - (self.sigma ** 2) / 2) * dt
        diffusion = self.sigma * np.sqrt(dt) * Z
        self.S_t = self.S_t * np.exp(drift + diffusion)
        return self.S_t

    def generate_orders(self, base_price, num_orders=3):
        orders = []
        for _ in range(num_orders):
            # 2. Maker vs Taker Logic (70% Maker to build book, 30% Taker to generate trades)
            is_maker = random.random() < 0.7 
            
            if is_maker:
                # MAKER: Bids below base, Asks above base (provides liquidity)
                bid_price = round(base_price * (1 - random.uniform(0.0001, 0.003)), 2)
                ask_price = round(base_price * (1 + random.uniform(0.0001, 0.003)), 2)
            else:
                # TAKER: Bids above base, Asks below base (crosses spread, executes trades)
                bid_price = round(base_price * (1 + random.uniform(0.0001, 0.001)), 2)
                ask_price = round(base_price * (1 - random.uniform(0.0001, 0.001)), 2)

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
                
                time.sleep(MARKET_TICK_S)
                
        except KeyboardInterrupt:
            logging.info("Market Generator stopped manually.")

if __name__ == "__main__":
    generator = SyntheticMarketGenerator(DEFAULT_SYMBOL, MARKET_INITIAL_PRICE, MARKET_MU, MARKET_SIGMA)
    generator.run()