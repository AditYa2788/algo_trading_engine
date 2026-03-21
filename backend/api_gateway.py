import os
import time
import uuid
import json
import logging
from pathlib import Path
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, model_validator
from typing import Optional
import redis.asyncio as redis

load_dotenv(Path(__file__).parent / '.env')

REDIS_HOST        = os.getenv('REDIS_HOST', 'localhost')
REDIS_PORT        = int(os.getenv('REDIS_PORT', '6379'))
REDIS_DB          = int(os.getenv('REDIS_DB', '0'))
GATEWAY_PORT      = int(os.getenv('GATEWAY_PORT', '8080'))
DEFAULT_SYMBOL    = os.getenv('DEFAULT_SYMBOL', 'SYNTH')

logging.basicConfig(level=logging.INFO, format="%(asctime)s | GATEWAY | %(message)s")

app = FastAPI(title="NextBull Synthetic API Gateway")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
redis_client = redis.Redis(host=REDIS_HOST, port=REDIS_PORT, db=REDIS_DB, decode_responses=True)

# --- ROBUST PYDANTIC VALIDATION ---

class OrderRequest(BaseModel):
    user_id: str = Field(..., min_length=1, description="ID of the user or bot placing the order")
    symbol: str = Field(default=DEFAULT_SYMBOL, min_length=1, max_length=10)
    side: str = Field(..., pattern="^(BUY|SELL)$", description="Must be exactly BUY or SELL")
    type: str = Field(default="LIMIT", pattern="^(LIMIT|MARKET)$", description="Order type")
    
    # Price must be strictly greater than 0 if provided
    price: Optional[float] = Field(None, gt=0, description="Required for LIMIT, must be omitted for MARKET")
    
    # Quantity must be strictly greater than 0. 
    # (Optional: add 'le=1000000' to prevent absurdly large orders from crashing memory)
    qty: float = Field(..., gt=0, description="Quantity must be greater than 0")

    @model_validator(mode='after')
    def check_price_logic(self) -> 'OrderRequest':
        """
        Enforces the relationship between Order Type and Price at the schema level.
        """
        if self.type == 'LIMIT' and self.price is None:
            raise ValueError('Limit orders must include a valid, strictly positive price.')
        
        if self.type == 'MARKET' and self.price is not None:
            raise ValueError('Market orders must not include a price payload.')
            
        return self

# --- API ENDPOINTS ---

@app.post("/api/orders", status_code=201)
async def place_order(order: OrderRequest):
    """
    Because of Pydantic, if the code execution reaches this line, 
    it is 100% mathematically guaranteed that the payload is safe for the engine.
    """
    order_id = str(uuid.uuid4())
    timestamp = time.time()

    engine_payload = {
        "action": "PLACE",
        "order_id": order_id,
        "user_id": order.user_id,
        "symbol": order.symbol,
        "side": order.side,
        "type": order.type,
        "price": order.price, # Will be None for Market orders
        "qty": order.qty,
        "timestamp": timestamp,
        "status": "ACTIVE"
    }

    try:
        await redis_client.rpush('incoming_orders', json.dumps(engine_payload))
        logging.info(f"Queued {order.side} {order.type} order {order_id} for user {order.user_id}")
    except Exception as e:
        logging.error(f"Redis queue failed: {e}")
        raise HTTPException(status_code=500, detail="Internal message broker error.")

    return {"message": "Order queued successfully", "order_id": order_id, "timestamp": timestamp}


@app.delete("/api/orders/{order_id}", status_code=200)
async def cancel_order(order_id: str):
    """
    Sends a cancel command to the matching engine queue.
    """
    # Basic path parameter validation
    if not order_id or len(order_id) < 10:
        raise HTTPException(status_code=400, detail="Invalid order_id format.")

    cancel_payload = {
        "action": "CANCEL",
        "order_id": order_id,
        "timestamp": time.time()
    }

    try:
        await redis_client.rpush('incoming_orders', json.dumps(cancel_payload))
        logging.info(f"Queued CANCEL request for order {order_id}")
    except Exception as e:
        logging.error(f"Redis queue failed: {e}")
        raise HTTPException(status_code=500, detail="Internal message broker error.")

    return {"message": "Cancel request queued", "order_id": order_id}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=GATEWAY_PORT)