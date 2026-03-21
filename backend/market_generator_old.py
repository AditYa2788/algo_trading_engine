import uuid
import numpy as np
import time
import logging
import random

# Configure standard logging to print to the console
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S"
)

class SyntheticMarketGenerator:
    def __init__(self, symbol, initial_price=100.0, mu=0.0001, sigma=0.001):
        """
        Initialize the GBM parameters.
        mu: Expected return (drift). Kept very small for high-frequency ticks.
        sigma: Volatility (diffusion). Controls how wild the price swings are.
        """
        self.symbol = symbol
        self.S_t = initial_price  # Starting price (S_0)
        self.mu = mu
        self.sigma = sigma

    def calculate_next_price(self, dt=1):
        """
        Calculates the next price tick using Geometric Brownian Motion.
        """
        # Z is a draw from a standard normal distribution (mean=0, variance=1)
        Z = np.random.standard_normal()
        
        # Calculate the drift and diffusion components
        drift = (self.mu - (self.sigma ** 2) / 2) * dt
        diffusion = self.sigma * np.sqrt(dt) * Z
        
        # Apply the GBM formula to update the baseline price
        self.S_t = self.S_t * np.exp(drift + diffusion)
        return self.S_t

    def generate_orders(self, base_price, num_orders=3):
        """
        Generates a flurry of randomized Limit Bids and Asks around the base price.
        """
        orders = []
        for _ in range(num_orders):
            # Generate a Bid (Buy order) slightly below the baseline price
            # Spread is randomized between 0.01% and 0.1% away from baseline
            bid_price = round(base_price * (1 - random.uniform(0.0001, 0.001)), 2)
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

            # Generate an Ask (Sell order) slightly above the baseline price
            ask_price = round(base_price * (1 + random.uniform(0.0001, 0.001)), 2)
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
        """
        The main loop that acts as the continuous background process.
        """
        logging.info(f"Starting Synthetic Market Generator for {self.symbol}...")
        logging.info(f"Initial Price: ${self.S_t:.2f} | Drift (mu): {self.mu} | Volatility (sigma): {self.sigma}")
        
        try:
            while True:
                # 1. Calculate the new baseline price for this tick
                current_price = self.calculate_next_price(dt=1)
                logging.info(f"--- Baseline Price Updated: ${current_price:.2f} ---")
                
                # 2. Generate a random flurry of limit orders (e.g., 2 to 6 pairs per tick)
                new_orders = self.generate_orders(current_price, num_orders=random.randint(2, 6))
                
                # 3. Log the generated orders (Later, this is where you push to Redis)
                for order in new_orders:
                    # Formatting nicely for console readability
                    if order['side'] == 'BUY':
                        logging.info(f"[BID] Added -> {order['qty']} @ ${order['price']:.2f}")
                    else:
                        logging.warning(f"[ASK] Added -> {order['qty']} @ ${order['price']:.2f}")
                
                # Simulate time passing (1 second per tick)
                time.sleep(1)
                
        except KeyboardInterrupt:
            logging.info("Market Generator stopped manually.")

if __name__ == "__main__":
    # Initialize the generator with a starting price of $150.00
    generator = SyntheticMarketGenerator(
        symbol="SYNTH", 
        initial_price=150.0, 
        mu=0.00005,  # Very low drift so it doesn't trend to infinity instantly
        sigma=0.0015 # Enough volatility to create a realistic spread
    )
    generator.run()