import os
import time
import uuid
import json
import logging
import hashlib
import hmac
from functools import lru_cache
from typing import Optional

import jwt
from fastapi import FastAPI, HTTPException, Depends, Response, Request, Cookie
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, model_validator
import redis.asyncio as redis

from prometheus_client import Counter, Histogram, CollectorRegistry, generate_latest, CONTENT_TYPE_LATEST
from env_loader import load_backend_env
from log_config import setup_logging

load_backend_env()
setup_logging("gateway")

REDIS_HOST     = os.getenv('REDIS_HOST', 'localhost')
REDIS_PORT     = int(os.getenv('REDIS_PORT', '6379'))
REDIS_DB       = int(os.getenv('REDIS_DB', '0'))
GATEWAY_PORT   = int(os.getenv('GATEWAY_PORT', '8080'))
DEFAULT_SYMBOL = os.getenv('DEFAULT_SYMBOL', 'SYNTH')
MARKET_INITIAL_PRICE = float(os.getenv('MARKET_INITIAL_PRICE', '150.0'))

JWT_SECRET       = os.getenv('JWT_SECRET', 'synth-bull-dev-secret-change-in-prod')
JWT_ALGO         = 'HS256'
ACCESS_TTL_SEC   = 15 * 60       # 15 minutes
REFRESH_TTL_SEC  = 7 * 24 * 3600 # 7 days
STARTING_CAPITAL = 100_000.0


# Gateway metrics are exposed via /metrics (Prometheus scrapes this container).
_REGISTRY = CollectorRegistry()
GATEWAY_AUTH_LOGIN_TOTAL = Counter(
    "gateway_auth_login_total",
    "Total authentication logins",
    registry=_REGISTRY,
)
GATEWAY_AUTH_REFRESH_TOTAL = Counter(
    "gateway_auth_refresh_total",
    "Total authentication refreshes",
    registry=_REGISTRY,
)
GATEWAY_ORDER_PLACE_TOTAL = Counter(
    "gateway_order_place_total",
    "Total order placement requests accepted by the gateway",
    ["side", "type", "result"],
    registry=_REGISTRY,
)
GATEWAY_ORDER_PLACE_LATENCY_SECONDS = Histogram(
    "gateway_order_place_latency_seconds",
    "Latency for the /api/orders placement endpoint",
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5),
    registry=_REGISTRY,
)
GATEWAY_ORDER_CANCEL_LATENCY_SECONDS = Histogram(
    "gateway_order_cancel_latency_seconds",
    "Latency for the /api/orders cancellation endpoint",
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5),
    registry=_REGISTRY,
)
GATEWAY_ORDER_CANCEL_TOTAL = Counter(
    "gateway_order_cancel_total",
    "Total cancel requests accepted by the gateway",
    ["result"],
    registry=_REGISTRY,
)
GATEWAY_QUEUE_PUSH_FAILURES_TOTAL = Counter(
    "gateway_queue_push_failures_total",
    "Failures while pushing orders/cancels to incoming_orders",
    registry=_REGISTRY,
)
GATEWAY_CASH_HOLD_SUCCESS_TOTAL = Counter(
    "gateway_cash_hold_success_total",
    "Total successful cash hold reservations (BUY LIMIT)",
    ["side"],
    registry=_REGISTRY,
)
GATEWAY_CASH_HOLD_FAILURE_TOTAL = Counter(
    "gateway_cash_hold_failure_total",
    "Total failed cash hold reservations (BUY LIMIT)",
    ["side"],
    registry=_REGISTRY,
)
GATEWAY_HEALTHCHECK_TOTAL = Counter(
    "gateway_healthcheck_total",
    "Healthcheck endpoint hits",
    registry=_REGISTRY,
)

# ── Pre-seeded demo users (in-memory, immutable config) ───────────────────────
# Passwords are hashed with SHA-256 (no external dependency, fine for a demo).
# In production this would be bcrypt + a real user store.

def _hash_pw(pw: str) -> str:
    return hashlib.sha256(pw.encode()).hexdigest()

USERS: dict[str, dict] = {
    "demo":  {"user_id": "a1b2c3d4-demo-0001-0000-000000000001", "hash": _hash_pw("demo123"),  "username": "demo"},
    "judge": {"user_id": "a1b2c3d4-judg-0002-0000-000000000002", "hash": _hash_pw("judge123"), "username": "judge"},
    "bot":   {"user_id": "a1b2c3d4-bot0-0003-0000-000000000003", "hash": _hash_pw("bot123"),   "username": "bot"},
}

# ── JWT helpers ───────────────────────────────────────────────────────────────

def _create_token(user_id: str, username: str, ttl: int) -> str:
    return jwt.encode(
        {"sub": user_id, "username": username, "exp": time.time() + ttl},
        JWT_SECRET,
        algorithm=JWT_ALGO,
    )

@lru_cache(maxsize=256)
def _decode_token(token: str) -> dict:
    # Cache valid decoded payloads so repeated requests from the same active
    # token skip the HMAC-SHA256 verification. Exceptions are never cached by
    # lru_cache so invalid / expired tokens always re-verify.
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGO])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")

# ── FastAPI dependency — extract verified user from Authorization header ──────

async def get_current_user(request: Request) -> dict:
    auth = request.headers.get("Authorization")
    if not auth or not auth.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or malformed Authorization header")
    payload = _decode_token(auth.split(" ", 1)[1])
    return payload

# ── App setup ─────────────────────────────────────────────────────────────────

app = FastAPI(title="NextBull Synthetic API Gateway")

# Browsers reject credentialed requests when Access-Control-Allow-Origin is *.
# withCredentials on login/refresh requires a concrete origin (e.g. http://localhost:5173).
_cors_regex = os.getenv(
    "CORS_ALLOW_ORIGIN_REGEX",
    r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=_cors_regex,
    allow_methods=["*"],
    allow_headers=["*"],
    allow_credentials=True,
)

socket_path = "/var/run/redis/redis.sock"
if os.path.exists(socket_path):
    redis_client = redis.Redis(unix_socket_path=socket_path, db=REDIS_DB, decode_responses=True)
    logging.info("Gateway connected to Redis via Unix Domain Socket.")
else:
    redis_client = redis.Redis(host=REDIS_HOST, port=REDIS_PORT, db=REDIS_DB, decode_responses=True)


async def _ensure_portfolio_seeded(pkey: str) -> None:
    """HSETNX defaults if missing — Redis has no row after FLUSHDB or refresh-only sessions."""
    await redis_client.hsetnx(pkey, "cash", str(STARTING_CAPITAL))
    await redis_client.hsetnx(pkey, "position", "0")
    await redis_client.hsetnx(pkey, "avg_cost", "0")
    await redis_client.hsetnx(pkey, "realized_pnl", "0")
    await redis_client.hsetnx(pkey, "held", "0")


@app.get("/metrics")
async def metrics():
    return Response(generate_latest(_REGISTRY), media_type=CONTENT_TYPE_LATEST)


@app.get("/healthz")
async def healthz():
    GATEWAY_HEALTHCHECK_TOTAL.inc()
    return {"status": "ok"}

# ── Auth models ───────────────────────────────────────────────────────────────

class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)

# ── Auth endpoints ────────────────────────────────────────────────────────────

@app.post("/auth/login")
async def login(body: LoginRequest, response: Response):
    user = USERS.get(body.username)
    if not user or not hmac.compare_digest(user["hash"], _hash_pw(body.password)):
        raise HTTPException(status_code=401, detail="Invalid credentials")

    user_id  = user["user_id"]
    username = user["username"]

    access_token  = _create_token(user_id, username, ACCESS_TTL_SEC)
    refresh_token = _create_token(user_id, username, REFRESH_TTL_SEC)

    pkey = f"portfolio:{user_id}"
    await _ensure_portfolio_seeded(pkey)

    # Set refresh token as httpOnly cookie
    response.set_cookie(
        key="refresh_token",
        value=refresh_token,
        httponly=True,
        samesite="lax",
        max_age=REFRESH_TTL_SEC,
        path="/auth",
    )

    logging.info(f"Login: {username} ({user_id})")
    GATEWAY_AUTH_LOGIN_TOTAL.inc()

    return {
        "access_token": access_token,
        "user_id":      user_id,
        "username":     username,
    }


@app.post("/auth/refresh")
async def refresh(refresh_token: Optional[str] = Cookie(None)):
    if not refresh_token:
        raise HTTPException(status_code=401, detail="No refresh token")

    payload = _decode_token(refresh_token)
    new_access = _create_token(payload["sub"], payload["username"], ACCESS_TTL_SEC)

    GATEWAY_AUTH_REFRESH_TOTAL.inc()
    return {"access_token": new_access}


@app.post("/auth/logout")
async def logout(response: Response):
    """Clear refresh cookie so the browser cannot obtain new access tokens after logout."""
    # Must match path + httponly + samesite used in /auth/login or the browser keeps the old cookie.
    response.delete_cookie(
        key="refresh_token",
        path="/auth",
        httponly=True,
        samesite="lax",
    )
    return {"ok": True}


@app.get("/auth/me")
async def me(user: dict = Depends(get_current_user)):
    user_id = user["sub"]
    pkey    = f"portfolio:{user_id}"
    await _ensure_portfolio_seeded(pkey)
    raw     = await redis_client.hgetall(pkey)

    portfolio = {
        "cash":         float(raw.get("cash") or STARTING_CAPITAL),
        "position":     float(raw.get("position") or 0),
        "avg_cost":     float(raw.get("avg_cost") or 0),
        "realized_pnl": float(raw.get("realized_pnl") or 0),
        "held":         float(raw.get("held") or 0),
    }

    return {
        "user_id":   user_id,
        "username":  user["username"],
        "portfolio": portfolio,
    }

# ── Order models ──────────────────────────────────────────────────────────────

class OrderRequest(BaseModel):
    symbol: str = Field(default=DEFAULT_SYMBOL, min_length=1, max_length=10)
    side: str = Field(..., pattern="^(BUY|SELL)$")
    type: str = Field(default="LIMIT", pattern="^(LIMIT|MARKET)$")
    price: Optional[float] = Field(None, gt=0)
    qty: float = Field(..., gt=0)

    @model_validator(mode='after')
    def check_price_logic(self) -> 'OrderRequest':
        if self.type == 'LIMIT' and self.price is None:
            raise ValueError('Limit orders must include a valid, strictly positive price.')
        if self.type == 'MARKET' and self.price is not None:
            raise ValueError('Market orders must not include a price payload.')
        return self

# ── Order endpoints (protected) ──────────────────────────────────────────────

# Atomic: read position + cash/held and reserve BUY cash or SELL short-margin in one eval (no TOCTOU).
# BUY hold: full notional for net-new long qty; for short cover, reserve incremental loss
# max(0, cover_qty * (price - 2*avg)) when that is positive. When cover is flat/profitable
# (need <= 0), reserve full cover notional so concurrent BUYs cannot both pass with zero hold
# and leave the second fill acting as an unreserved long after the first clears the short.
HOLD_SCRIPT = """
local function to_units(x)
    local n = tonumber(x)
    if n == nil then return 0 end
    return math.floor(n * 10000 + 0.5)
end

local pkey = KEYS[1]
local side = ARGV[1]
local price = tonumber(ARGV[2])
local qty = tonumber(ARGV[3])

local cash_u = to_units(redis.call('HGET', pkey, 'cash'))
local held_u = to_units(redis.call('HGET', pkey, 'held'))
local pos = tonumber(redis.call('HGET', pkey, 'position')) or 0

local hold_amount = 0
if side == "BUY" then
    local cover_qty = 0
    if pos < 0 then
        cover_qty = math.min(qty, -pos)
    end
    local long_qty = qty - cover_qty
    hold_amount = price * long_qty
    if cover_qty > 0 then
        local avg = tonumber(redis.call('HGET', pkey, 'avg_cost')) or 0
        local need_cover = cover_qty * (price - 2 * avg)
        local hold_cover = price * cover_qty
        if need_cover > 0 then
            hold_cover = need_cover
        end
        hold_amount = hold_amount + hold_cover
    end
elseif side == "SELL" then
    local short_qty = qty
    if pos > 0 then
        short_qty = math.max(0, qty - pos)
    end
    if short_qty > 0 then
        hold_amount = price * short_qty
    end
end

if hold_amount <= 0 then return {1, "0"} end

local hold_u = to_units(hold_amount)
if cash_u - held_u < hold_u then
    return {0, tostring(hold_amount)}
end

redis.call('HINCRBYFLOAT', pkey, 'held', hold_amount)
return {1, tostring(hold_amount)}
"""

@app.post("/api/orders", status_code=201)
async def place_order(order: OrderRequest, user: dict = Depends(get_current_user)):
    start = time.monotonic()
    user_id   = user["sub"]
    order_id  = str(uuid.uuid4())
    timestamp = time.time()
    pkey      = f"portfolio:{user_id}"
    side_label = order.side
    type_label = order.type
    result_label = "queued"

    execution_price = order.price
    if order.type == "MARKET":
        try:
            raw_hist = await redis_client.lindex("trade_history", 0)
            ref_price = float(json.loads(raw_hist)["price"]) if raw_hist else MARKET_INITIAL_PRICE
        except Exception:
            ref_price = MARKET_INITIAL_PRICE
        execution_price = round(ref_price * 1.05, 2) if order.side == "BUY" else round(ref_price * 0.95, 2)

    await _ensure_portfolio_seeded(pkey)
    result = await redis_client.eval(
        HOLD_SCRIPT, 1, pkey, order.side, str(execution_price), str(order.qty),
    )
    ok = result[0]
    required_hold_str = result[1]
    hold_amount = float(required_hold_str)

    if not ok:
        raw_pf = await redis_client.hgetall(pkey)
        cash_v = float(raw_pf.get("cash") or 0)
        held_v = float(raw_pf.get("held") or 0)
        avail_v = cash_v - held_v
        result_label = "insufficient_cash"
        GATEWAY_CASH_HOLD_FAILURE_TOTAL.labels(side=side_label).inc()
        GATEWAY_ORDER_PLACE_TOTAL.labels(side=side_label, type=type_label, result=result_label).inc()
        GATEWAY_ORDER_PLACE_LATENCY_SECONDS.observe(time.monotonic() - start)
        logging.warning(
            "HOLD rejected user=%s cash=%s held=%s avail=%s need=%s price=%s qty=%s",
            user_id,
            cash_v,
            held_v,
            avail_v,
            hold_amount,
            execution_price,
            order.qty,
        )
        raise HTTPException(
            status_code=400,
            detail={
                "message":         "Insufficient available cash/margin for this order",
                "cash":            cash_v,
                "held":            held_v,
                "available":       avail_v,
                "required_hold":   hold_amount,
            },
        )

    if hold_amount > 0:
        await redis_client.set(f"order_hold:{order_id}", json.dumps({
            "user_id": user_id, "amount": hold_amount,
        }), ex=86400)
        logging.info(f"Held ${hold_amount:.2f} for {order.side} {order.type} {order_id}")
        GATEWAY_CASH_HOLD_SUCCESS_TOTAL.labels(side=side_label).inc()

    engine_payload = {
        "action":    "PLACE",
        "order_id":  order_id,
        "user_id":   user_id,
        "symbol":    order.symbol,
        "side":      order.side,
        "type":      order.type,
        "price":     execution_price, # Passes the protected cap to the engine
        "qty":       order.qty,
        "timestamp": timestamp,
        "status":    "active",
    }

    try:
        await redis_client.rpush('incoming_orders', json.dumps(engine_payload))
        logging.info(f"Queued {order.side} {order.type} order {order_id} for user {user_id}")
    except Exception as e:
        result_label = "failed"
        GATEWAY_QUEUE_PUSH_FAILURES_TOTAL.inc()
        if hold_amount > 0:
            await redis_client.hincrbyfloat(pkey, "held", -hold_amount)
            await redis_client.delete(f"order_hold:{order_id}")
        logging.error(f"Redis queue failed: {e}")
        GATEWAY_ORDER_PLACE_TOTAL.labels(side=side_label, type=type_label, result=result_label).inc()
        GATEWAY_ORDER_PLACE_LATENCY_SECONDS.observe(time.monotonic() - start)
        raise HTTPException(status_code=500, detail="Internal message broker error.")

    # Persist user order for retrieval after page refresh
    order_record = {
        "order_id":  order_id,
        "user_id":   user_id,
        "side":      order.side,
        "type":      order.type,
        "price":     execution_price,
        "qty":       order.qty,
        "timestamp": timestamp,
        "status":    "active",
    }
    pipe = redis_client.pipeline()
    pipe.set(f"order:{order_id}", json.dumps(order_record), ex=86400)
    pipe.lpush(f"user_orders:{user_id}", order_id)
    pipe.ltrim(f"user_orders:{user_id}", 0, 99)
    await pipe.execute()

    GATEWAY_ORDER_PLACE_TOTAL.labels(side=side_label, type=type_label, result=result_label).inc()
    GATEWAY_ORDER_PLACE_LATENCY_SECONDS.observe(time.monotonic() - start)
    return {"message": "Order queued successfully", "order_id": order_id, "timestamp": timestamp}


@app.delete("/api/orders/{order_id}", status_code=200)
async def cancel_order(order_id: str, user: dict = Depends(get_current_user)):
    start = time.monotonic()
    if not order_id or len(order_id) < 10:
        raise HTTPException(status_code=400, detail="Invalid order_id format.")

    result_label = "queued"
    cancel_payload = {
        "action":   "CANCEL",
        "order_id": order_id,
        "user_id":  user["sub"],
        "timestamp": time.time(),
    }

    try:
        await redis_client.rpush('incoming_orders', json.dumps(cancel_payload))
        logging.info(f"Queued CANCEL request for order {order_id}")
    except Exception as e:
        result_label = "failed"
        GATEWAY_QUEUE_PUSH_FAILURES_TOTAL.inc()
        logging.error(f"Redis queue failed: {e}")
        GATEWAY_ORDER_CANCEL_TOTAL.labels(result=result_label).inc()
        GATEWAY_ORDER_CANCEL_LATENCY_SECONDS.observe(time.monotonic() - start)
        raise HTTPException(status_code=500, detail="Internal message broker error.")

    GATEWAY_ORDER_CANCEL_TOTAL.labels(result=result_label).inc()
    GATEWAY_ORDER_CANCEL_LATENCY_SECONDS.observe(time.monotonic() - start)
    return {"message": "Cancel request queued", "order_id": order_id}


_VALID_RESOLUTIONS  = {"1s", "5s", "15s", "1m", "5m", "15m", "1h"}
_MAX_CANDLES        = 5_000   # hard cap — prevents accidental multi-MB responses

# Default look-back per resolution when start=0 (matches candle_builder retention defaults)
_DEFAULT_LOOKBACK = {
    "1s": 86_400, "5s": 86_400, "15s": 86_400,
    "1m": 7 * 86_400, "5m": 30 * 86_400, "15m": 30 * 86_400, "1h": 90 * 86_400,
}


@app.get("/api/history")
async def get_history(
    symbol:     str = DEFAULT_SYMBOL,
    resolution: str = "1s",
    start:      int = 0,
    end:        int = 0,
):
    if resolution not in _VALID_RESOLUTIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid resolution '{resolution}'. Valid: {sorted(_VALID_RESOLUTIONS)}",
        )

    now = int(time.time())

    if end <= 0:
        end = now
    if start <= 0:
        start = end - _DEFAULT_LOOKBACK[resolution]

    if start >= end:
        raise HTTPException(status_code=400, detail="'start' must be less than 'end'.")
    if end > now + 60:
        raise HTTPException(status_code=400, detail="'end' is too far in the future.")

    key = f"history:ohlcv:{resolution}"
    raw = await redis_client.zrangebyscore(key, start, end)

    if not raw:
        return {"symbol": symbol, "resolution": resolution, "start": start, "end": end, "data": []}

    candles = [json.loads(c) for c in raw]

    # Cap response size — if somehow more than _MAX_CANDLES arrived, return the most recent ones
    if len(candles) > _MAX_CANDLES:
        candles = candles[-_MAX_CANDLES:]

    return {
        "symbol":     symbol,
        "resolution": resolution,
        "start":      start,
        "end":        end,
        "count":      len(candles),
        "data":       candles,
    }


@app.get("/api/orders")
async def get_orders(user: dict = Depends(get_current_user)):
    user_id = user["sub"]
    # SURGICAL EDIT: Changed "sub" to 'sub' to fix Python 3.11 syntax error
    order_ids = await redis_client.lrange(f"user_orders:{user_id}", 0, 99)
    if not order_ids:
        return {"orders": []}
    # Pipeline all gets in one round-trip instead of one per order (N+1 problem).
    pipe = redis_client.pipeline()
    for oid in order_ids:
        pipe.get(f"order:{oid}")
    results = await pipe.execute()
    orders = [json.loads(raw) for raw in results if raw]
    return {"orders": orders}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=GATEWAY_PORT)