
# Backend — Critical Technical Documentation

This document is the authoritative reference for the five Python microservices that power the exchange.  
It covers what each script does, the exact Redis primitives it touches, and how they cooperate to move
an order from submission to a live WebSocket frame.

---

## Table of Contents

1. [High-Level Architecture](#1-high-level-architecture)
2. [Redis as the Central Nervous System](#2-redis-as-the-central-nervous-system)
   - 2.4 [Resetting Redis (fresh portfolios, orders, queues)](#24-resetting-redis-fresh-portfolios-orders-queues)
3. [Service-by-Service Reference](#3-service-by-service-reference)
   - 3.1 [Matching Engine (`matching_engine.py`)](#31-matching-engine-matching_enginepy)
   - 3.2 [Synthetic Market Generator (`market_generator.py`)](#32-synthetic-market-generator-market_generatorpy)
   - 3.3 [API Gateway (`api_gateway.py`)](#33-api-gateway-api_gatewaypy)
   - 3.4 [WebSocket Broadcaster (`websocket_server.py`)](#34-websocket-broadcaster-websocket_serverpy)
   - 3.5 [Portfolio Service (`portfolio_service.py`)](#35-portfolio-service-portfolio_servicepy)
4. [End-to-End Data Flow](#4-end-to-end-data-flow)
5. [Redis Key Reference](#5-redis-key-reference)
6. [Configuration & Environment Variables](#6-configuration--environment-variables)
7. [Startup Order & Dependency Rules](#7-startup-order--dependency-rules)
8. [Known Edge Cases & Design Decisions](#8-known-edge-cases--design-decisions)
9. [How to Run](#9-how-to-run)
10. [Roadmap](#10-roadmap)

---

## 1. High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        PRODUCERS                                 │
│                                                                  │
│   ┌───────────────────┐       ┌──────────────────────────────┐  │
│   │  market_generator │       │       api_gateway            │  │
│   │  (GBM-driven bot) │       │  (FastAPI  :8080)            │  │
│   └────────┬──────────┘       └──────────────┬───────────────┘  │
│            │  RPUSH                           │  RPUSH           │
│            ▼                                 ▼                   │
│   ─────────────────────────────────────────────────────────     │
│              Redis LIST  ·  incoming_orders                      │
│   ─────────────────────────────────────────────────────────     │
│                             │  BLPOP                            │
│                             ▼                                    │
│                  ┌──────────────────────┐                        │
│                  │   matching_engine    │ ◄── In-Memory LOB       │
│                  │   (single-threaded   │     (bids / asks /     │
│                  │    worker)           │      order_map)        │
│                  └──────┬───────────────┘                        │
│                         │  PUBLISH  +  LPUSH/LTRIM               │
│                         ▼                                        │
│   ─────────────────────────────────────────────────────────     │
│     Redis PUBSUB · market_updates   │  Redis LIST · trade_history│
│   ─────────────────────────────────────────────────────────     │
│                         │  SUBSCRIBE / LRANGE                    │
│                         ▼                                        │
│              ┌───────────────────────┐                           │
│              │  websocket_server     │ ──► ws://localhost:8000   │
│              │  (FastAPI  :8000)     │     /ws/market            │
│              └───────────────────────┘                           │
│                                                CONSUMERS: React  │
└─────────────────────────────────────────────────────────────────┘
```

There are **two producer paths** into Redis:

| Producer | What it pushes | Redis operation |
|---|---|---|
| `market_generator.py` | Randomized synthetic Limit orders (BUY + SELL pairs) | `RPUSH incoming_orders` |
| `api_gateway.py` | Human/bot LIMIT/MARKET/CANCEL orders from the HTTP API | `RPUSH incoming_orders` |

There is exactly **one consumer** of the queue: `matching_engine.py`.  
After matching, it fans out results over **one Pub/Sub channel** consumed by `websocket_server.py`
and by `portfolio_service.py` (which subscribes to the same channel to update per-user portfolios
and publish `PORTFOLIO` snapshots).

---

## 2. Redis as the Central Nervous System

The system uses **three primary Redis structures** (plus per-user portfolio hashes), each with a distinct role:

### 2.1 `incoming_orders` — Redis List (Work Queue)

**Purpose**: Decouples order ingestion from order execution.  
**Write** (both producers): `RPUSH incoming_orders <json>`  
**Read** (engine only): `BLPOP incoming_orders 0` — blocks until an item arrives, pops from the left.

Because RPUSH appends to the right and BLPOP consumes from the left, this forms a strict FIFO queue.
The engine never polls; it sleeps in the kernel until work arrives, giving zero idle CPU usage.

### 2.2 `market_updates` — Redis Pub/Sub Channel

**Purpose**: Broadcast real-time engine events (trades, depth snapshots, cancellations) to any number of
WebSocket connections without the engine needing to know how many clients exist.  
**Publish** (engine): `PUBLISH market_updates <json>`  
**Subscribe** (broadcaster): `pubsub.subscribe('market_updates')` then `get_message()` polling.

The following event types flow through this channel (non-exhaustive; the engine and portfolio
service may emit additional shapes):

| `event` field | Payload fields | When emitted |
|---|---|---|
| `TRADE` | `price`, `volume`, `buyer_id`, `seller_id`, `ts` | Every matched trade |
| `DEPTH` | `bids[]`, `asks[]` | After every PLACE or CANCEL |
| `CANCELED` | `order_id` | After a successful cancel |
| `FILLED` | `order_id`, `user_id`, `side` | When a resting or taker order is fully filled |
| `PORTFOLIO` | `user_id`, `cash`, `position`, `avg_cost`, `realized_pnl`, `held` | Full snapshot after a portfolio-affecting trade or hold change (see §3.5) |

### 2.3 `trade_history` — Redis List (Persistent Ring Buffer)

**Purpose**: Store the last N trades so new WebSocket clients can receive a fully-seeded chart without
waiting for live trades to accumulate.  
**Write** (engine): `LPUSH trade_history <json>` followed immediately by `LTRIM trade_history 0 1999`  
**Read** (broadcaster): `LRANGE trade_history 0 999` — fetched once per new client connection.

Because `LPUSH` prepends, the list is always newest-first. The broadcaster reverses the slice before
sending so the client receives trades in chronological order.

### 2.4 Resetting Redis (fresh portfolios, orders, queues)

All exchange state lives in Redis: the order queue, pub/sub is ephemeral, but **hashes and lists**
(portfolios, `user_orders:*`, `order:*`, `order_hold:*`, `trade_history`, etc.) persist until
cleared. To wipe everything and start from a clean slate (e.g. before a demo or after testing):

**Local `redis-server` (default DB 0):**

```bash
redis-cli FLUSHDB
```

**Docker Compose** (service name `redis`, same DB as `REDIS_DB` in `.env`, usually `0`):

```bash
docker compose exec redis redis-cli FLUSHDB
```

Optional — also delete the named volume so the on-disk AOF file is gone (full reset):

```bash
docker compose down -v
docker compose up --build
```

After `FLUSHDB`, restart or let services reconnect; the next login re-seeds portfolios via `HSETNX`,
and the matching engine’s in-memory LOB is empty until new orders arrive.

> **Remember:** `FLUSHDB` affects only the selected logical database (`SELECT n`). This project uses
> `REDIS_DB` (default `0`).

---

## 3. Service-by-Service Reference

### 3.1 Matching Engine (`matching_engine.py`)

**Role**: The core exchange. Single-threaded, purely in-memory, authoritative state of the order book.

#### In-Memory Data Structures

```python
self.bids      = {}   # dict[price_float → deque[order_dict]]   — resting buy orders
self.asks      = {}   # dict[price_float → deque[order_dict]]   — resting sell orders
self.order_map = {}   # dict[order_id_str → order_dict]         — O(1) cancel lookup
```

`bids` and `asks` are plain Python dicts keyed by price. Each price level holds a `collections.deque`
of order dicts, maintaining FIFO time priority within the level at O(1) append/popleft cost.

#### Order Processing Flow

```
BLPOP incoming_orders
        │
        ▼
process_order(message)
        │
        ├── action == "PLACE" ──► place_order()
        │                              │
        │                    side == "BUY"  ──► match_buy()
        │                    side == "SELL" ──► match_sell()
        │                              │
        │                    broadcast_depth()
        │
        └── action == "CANCEL" ──► cancel_order()   ← O(1) flag in order_map
                                        │
                                   PUBLISH CANCELED
                                   broadcast_depth()
```

#### Price-Time Priority

For a BUY order arriving as taker:
1. `sorted(self.asks.keys())` — prices iterated lowest-first (best ask first).
2. At each price level, `ask_queue[0]` is the oldest resting order (FIFO).
3. Execution stops when `ask_price > buy_price` or `remaining_qty == 0`. **LIMIT** orders use the
   submitted limit as `buy_price`. **MARKET** orders set `buy_price` to ~**5% above the best ask**
   (slippage cap); asks above that price are not consumed. Any unfilled quantity **rests on the bid
   side** at that cap price (limit-style remainder).

For a SELL order arriving as taker, the mirror applies: `sorted(self.bids.keys(), reverse=True)`,
with **MARKET** sells using ~**5% below the best bid** and resting remainder on the ask side if needed.

**Empty opposite book (MARKET only):** if there are no asks (buy) or no bids (sell), the engine cannot
derive a protection price. The order is **removed from `order_map`** and a **`CANCELED`** event is
published so clients and metrics do not retain a ghost order.

#### Lazy Deletion for Cancellations

Rather than scanning all price-level queues (O(N) worst case), `cancel_order()` only sets
`order_map[order_id]['status'] = "CANCELED"` and removes the entry from `order_map`.
When the matching loop eventually reaches that resting order at the front of its deque, it checks
`oldest_ask.get('status') == "CANCELED"` and pops it without execution. This makes cancellation
O(1) at the time of the cancel request; cleanup happens lazily during the next match attempt.

#### Self-Trade Prevention (STP)

The engine prevents a user from trading against their own resting orders. Inside `match_buy()` and
`match_sell()`, before executing against any resting maker order, the engine compares
`taker['user_id']` with `maker['user_id']`. On a match:

1. The maker order is temporarily `popleft()`-ed into a local `stp_skipped` list.
2. Matching continues against the next resting order at the same price level.
3. After the price level is exhausted, all skipped orders are restored via `appendleft()` in
   reverse order — preserving their original time priority relative to each other.

This means a self-trade order is silently bypassed; neither side is canceled. The resting order
stays in the book and can still match against other users. A log line is emitted for every skip:
`"STP: skipped self-trade ask <order_id>"`

#### Trade Execution

Every matched fill calls `execute_trade(maker_price, qty, buyer_id=..., seller_id=...)`:
- Publishes `{"event": "TRADE", "price": ..., "volume": ..., "buyer_id": ..., "seller_id": ..., "ts": ...}` to `market_updates`.
- `LPUSH`es `{"price": ..., "volume": ..., "ts": <unix float>}` into `trade_history`.
- `LTRIM`s `trade_history` to `TRADE_HISTORY_CAP` (default 2000) to cap memory.

Trades always execute at the **maker's resting price** (not the taker's submitted price), enforcing
market fairness.

#### FILLED Events

`_publish_filled(order)` emits `{"event": "FILLED", "order_id": ..., "user_id": ..., "side": ...}` when
a maker is fully consumed or when the taker order completes, so clients and downstream services can
attribute fills to accounts without trusting client-supplied identity.

---

### 3.2 Synthetic Market Generator (`market_generator.py`)

**Role**: Continuously injects synthetic limit orders so the book is never empty and trades fire
at realistic frequency (50-100+ messages/sec at default tick = 0.1 s with 2-6 order pairs/tick).

#### Mean-reverting price path

Each tick updates the reference price with volatility around a **baseline** `S_bar` (initialized to
`MARKET_INITIAL_PRICE`). The drift term is **mean-reverting**: `μ_t = θ · (S_bar - S_t)` with
`θ` taken from the constructor’s `mu` argument, which in Docker/prod is **`MARKET_MU`** from env.
The discrete step still uses the log-normal form with that dynamic drift and `MARKET_SIGMA`:

```
S_t = S_{t-1} · exp( (μ_t - σ²/2)·Δt  +  σ·√Δt·Z ),  Z ~ N(0,1),  Δt = 1
```

| Env var | Default | Meaning |
|---|---|---|
| `MARKET_INITIAL_PRICE` | 150.0 | Starting price S₀ and baseline S_bar |
| `MARKET_MU` | 0.00005 | Mean-reversion strength θ (not constant GBM drift) |
| `MARKET_SIGMA` | 0.0015 | Volatility per tick |
| `MARKET_TICK_S` | 0.1 | Wall-clock sleep between ticks (seconds) |

#### Order generation (maker / taker mix)

After each price step, `generate_orders(base_price, num_orders)` creates `num_orders` BUY/SELL pairs.
With probability **~70%** the pair is **maker**-style (bid below baseline, ask above) to deepen the
book; with **~30%** it is **taker**-style (bid above, ask below) to cross the spread and print trades.
Synthetic orders are still plain JSON on `incoming_orders` — indistinguishable from gateway orders.

RPUSH failures are counted in metrics and logged; successful pushes increment per-side counters.

#### Throughput

With `MARKET_TICK_S=0.1` and `num_orders = random.randint(2, 6)` (mean ~4), the generator pushes
~80 orders per second into the queue, comfortably within the 50-100 target.

---

### 3.3 API Gateway (`api_gateway.py`)

**Role**: The only HTTP entry point for human users (and optional bots). Validates credentials (JWT),
enriches orders with a verified `user_id` from the token, and queues orders without ever touching the
matching engine directly.

**Port**: `8080` (configurable via `GATEWAY_PORT`)  
**Framework**: FastAPI + Uvicorn (async I/O, single process)

#### Authentication

- **JWT access tokens** (15-minute lifetime) are returned in JSON from `POST /auth/login` and
  `POST /auth/refresh`. Clients send them as `Authorization: Bearer <token>` on protected routes.
- **Refresh tokens** (7-day lifetime) are issued as an **httpOnly** cookie (`refresh_token`, path
  `/auth`) so the browser can obtain new access tokens without storing long-lived secrets in JS.
- **`user_id` is taken only from the JWT `sub` claim** via `Depends(get_current_user)` — request
  bodies cannot spoof identity on order endpoints.
- **Pre-seeded users** (passwords stored as SHA-256 digests in an in-memory dict): `demo` / `demo123`,
  `judge` / `judge123`, `bot` / `bot123`. Each maps to a stable UUID-style `user_id`.
- On **login**, the gateway runs `HSETNX` on `portfolio:{user_id}` for `cash`, `position`,
  `avg_cost`, and `realized_pnl` so first-time users get an initial row without clobbering an existing
  portfolio.
- **`JWT_SECRET`** and **`STARTING_CAPITAL`** are configurable via environment (see §6).

#### Endpoints

| Method | Path | Auth | Payload / notes | Effect |
|---|---|---|---|---|
| `POST` | `/auth/login` | — | `{"username", "password"}` | Validates credentials; returns `access_token`, `user_id`, `username`; sets refresh cookie; `HSETNX` portfolio hash if new |
| `POST` | `/auth/refresh` | Cookie `refresh_token` | — | Issues a new access token (same `sub` / `username`) |
| `GET` | `/auth/me` | Bearer | — | Returns `user_id`, `username`, and current `portfolio` from Redis hash `portfolio:{user_id}` |
| `POST` | `/api/orders` | Bearer | `OrderRequest` JSON body | Sets `user_id` from JWT `sub`; holds cash for BUY LIMIT (integer-unit Lua check); RPUSHes to `incoming_orders`; persists to `order:{id}` + `user_orders:{uid}`; returns `order_id`, `timestamp`. Insufficient cash → 400 with structured JSON body (see above) |
| `GET` | `/api/orders` | Bearer | — | Returns last 100 orders for the authenticated user from Redis (`user_orders:{uid}` → `order:{id}`) |
| `DELETE` | `/api/orders/{order_id}` | Bearer | — | RPUSHes `action=CANCEL` with `user_id` from JWT to `incoming_orders` |

#### Cash Hold Lua Script

Before RPUSHing a BUY LIMIT order, the gateway runs an atomic Lua script to check available cash and
reserve the hold amount. To avoid floating-point drift caused by accumulated `HINCRBYFLOAT` operations,
the comparison is done in **integer units of 1e-4 USD** (i.e. `math.floor(value * 10000 + 0.5)`)
rather than as raw floats:

```lua
local function to_units(x) return math.floor(tonumber(x) * 10000 + 0.5) end
if cash_units - held_units < cost_units then return 0 end
redis.call('HINCRBYFLOAT', key, 'held', cost)
```

If the hold is rejected, the gateway returns **HTTP 400** with a structured JSON body so the
frontend can show exact figures without a separate portfolio fetch:

```json
{
  "message":       "Insufficient available cash for this order",
  "cash":          95000.0,
  "held":          5000.0,
  "available":     90000.0,
  "required_hold": 10000.0
}
```

A `WARNING` log line (`HOLD rejected user=… cash=… held=… avail=… need=… price=… qty=…`) is also
emitted for each rejection to aid debugging.

#### Pydantic Validation (`OrderRequest`)

The Pydantic model enforces these rules *before* any Redis write occurs:

| Field | Rule |
|---|---|
| `side` | Regex `^(BUY\|SELL)$` — rejects anything else at the schema level |
| `type` | Regex `^(LIMIT\|MARKET)$` |
| `price` | `gt=0` if provided; `None` for market orders |
| `qty` | `gt=0` — no zero or negative quantities |
| `@model_validator` | LIMIT orders must have `price`; MARKET orders must NOT have `price` |

If any rule fails, FastAPI returns `422 Unprocessable Entity` and nothing is written to Redis.

#### CORS

`CORSMiddleware` is configured with `allow_origins=["*"]` and `allow_credentials=True` so the
frontend can send cookies to `/auth/refresh` while developing against the React dev server
(`localhost:5173`) or a deployed origin.

---

### 3.4 WebSocket Broadcaster (`websocket_server.py`)

**Role**: Subscribes to the `market_updates` Pub/Sub channel and fans out every engine event to all
connected browser clients. Also serves historical trade data to newly connected clients.

**Port**: `8000` (configurable via `BROADCASTER_PORT`)  
**Endpoint**: `ws://localhost:8000/ws/market`

#### History-First Connect Protocol

When a new client opens the WebSocket, the server follows a strict two-step sequence:

```
Step 1:  LRANGE trade_history 0 999   (up to WS_HISTORY_LIMIT entries)
         Reverse the slice (Redis stores newest-first, client needs oldest-first)
         Send ONE frame: {"event": "HISTORY", "trades": [...]}

Step 2:  Add client to manager.active_connections
         (only now can live TRADE/DEPTH/CANCELED/FILLED/PORTFOLIO messages reach it)
```

Performing Step 1 *before* Step 2 eliminates the race condition where a live `TRADE` event could
arrive while history was being sent, causing a gap between the last history entry and the first
live update on the chart.

Any JSON published to `market_updates` — including `PORTFOLIO` snapshots from `portfolio_service.py`
— is forwarded verbatim to all connected clients; no broadcaster code change is required for new
event types.

#### `ConnectionManager`

A plain Python list tracks all active `WebSocket` objects. All sends fire concurrently via
`asyncio.gather()` so a slow or stalling client never delays delivery to the others:

```python
async def broadcast(self, message: str):
    async def send_to(ws: WebSocket):
        try:
            await ws.send_text(message)
        except Exception:
            self.remove(ws)   # auto-evict broken connections

    await asyncio.gather(*(send_to(ws) for ws in list(self.active_connections)))
```

Taking a snapshot of `self.active_connections` via `list(...)` before gathering prevents
mutation-during-iteration errors when a client disconnects mid-broadcast.

#### Redis Pub/Sub Listener

A single background coroutine (`redis_listener`) is created at application startup via
`asyncio.create_task()`. It uses `pubsub.get_message(timeout=1.0)` polling rather than
`async for pubsub.listen()` to avoid a known asyncio generator re-entrancy bug in `redis.asyncio`
(`RuntimeError: aclose(): asynchronous generator is already running`).

```python
message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
if message and message['type'] == 'message':
    await manager.broadcast(message['data'])
else:
    await asyncio.sleep(0.005)   # yield to event loop; avoid busy spin
```

The `0.005 s` sleep on no-message keeps CPU near zero while still delivering messages with
sub-5 ms additional latency.

---

### 3.5 Portfolio Service (`portfolio_service.py`)

**Role**: Subscribes to the same `market_updates` Pub/Sub channel as the WebSocket broadcaster.
On each `TRADE` event, the buyer leg and seller leg are considered independently: if `buyer_id` or
`seller_id` is in a fixed `KNOWN_USERS` set (O(1) lookup per side), that side's portfolio is updated —
cash, position, average cost, and realized P&L, including long/short positions, covering shorts, and
position flips. Synthetic generator traffic uses IDs outside this set, so those fills are skipped
with no Redis writes.

**Redis**: Persists each snapshot to a **Hash** at `portfolio:{user_id}` with fields `cash`,
`position`, `avg_cost`, `realized_pnl`, `held`.

**Cash Hold Release**: Also processes `FILLED` and `CANCELED` events. For each, reads
`order_hold:{order_id}` (set by the API gateway on BUY LIMIT placement). If present,
decrements `held` by the stored amount and deletes the key. This ensures reserved cash is
freed when orders complete or are cancelled.

**Pub/Sub**: After each update, publishes a **full** `PORTFOLIO` event (not a delta, includes
`held`) back to `market_updates` so the broadcaster fans it out to WebSocket clients.
Portfolio math (cash/position) is driven off `TRADE` legs; hold accounting is driven off
`FILLED`/`CANCELED` events.

**Implementation**: Synchronous `redis` client in a dedicated process — it does not participate in the
matching engine's single-threaded execution model.

---

## 4. End-to-End Data Flow

### Path A — Synthetic Market Order

```
market_generator.py
  1. calculate_next_price()   → new GBM S_t
  2. generate_orders(S_t)     → list of BUY/SELL dicts
  3. RPUSH incoming_orders    (one RPUSH per order)

matching_engine.py
  4. BLPOP incoming_orders    → wakes from sleep, pops oldest order
  5. place_order()            → match_buy() or match_sell()
  6. execute_trade(..., buyer_id, seller_id)
       ├── PUBLISH market_updates  {"event":"TRADE","price":...,"volume":...,"buyer_id":...,"seller_id":...}
       └── LPUSH trade_history     {"price":...,"volume":...,"ts":...}
     _publish_filled() as needed → {"event":"FILLED","order_id":...,"user_id":...,"side":...}
  7. broadcast_depth()
       └── PUBLISH market_updates  {"event":"DEPTH","bids":[...],"asks":[...]}

websocket_server.py
  8. redis_listener() receives TRADE message
  9. manager.broadcast(message['data'])
 10. Every connected WebSocket client receives the TRADE JSON frame
```

### Path B — Human Order via HTTP

```
Frontend (React)
  1. POST /auth/login or use stored access token
  2. POST /api/orders  Authorization: Bearer <access_token>
                         {"side":"BUY","type":"LIMIT","price":150.50,"qty":10,...}

api_gateway.py
  3. JWT validated via Depends(get_current_user) → 401 if missing/invalid/expired
  4. Pydantic validates payload → 422 if invalid
  5. Assigns order_id (UUID4), timestamp, user_id from JWT sub
  6. BUY LIMIT orders: atomic Lua script (integer-unit comparison to avoid float drift)
     checks cash_units - held_units >= cost_units, then HINCRBYFLOAT held +cost
     → 400 with {message, cash, held, available, required_hold} JSON if insufficient
     SET order_hold:{order_id} {"user_id","amount"} EX 86400
  7. RPUSH incoming_orders  {"action":"PLACE","order_id":"...","user_id":"<from JWT>",...}
  8. Returns {"order_id":"...","timestamp":...}  to frontend

(continues same as Path A from step 4 onwards)
```

### Path C — Cancel Order

```
Frontend (React)
  1. DELETE /api/orders/{order_id}  Authorization: Bearer <access_token>

api_gateway.py
  2. JWT validated; RPUSH incoming_orders  {"action":"CANCEL","order_id":"...","user_id":"<from JWT>"}

matching_engine.py
  3. BLPOP → process_order() → cancel_order(order_id)
  4. Flags order_map[order_id]['status'] = "CANCELED"  (O(1))
  5. PUBLISH market_updates  {"event":"CANCELED","order_id":"..."}
  6. broadcast_depth()

portfolio_service.py
  7. Reads order_hold:{order_id} → if exists, HINCRBYFLOAT held -(amount), DELETE key
  8. Publishes PORTFOLIO event with updated held

websocket_server.py
  9. CANCELED + PORTFOLIO frames forwarded to all clients
Frontend updates the order's status badge to "CANCELED" and releases held cash in UI
```

### Path D — New Browser Client Connecting

```
Browser
  1. WebSocket connect to ws://localhost:8000/ws/market

websocket_server.py
  2. LRANGE trade_history 0 999   (newest-first from Redis)
  3. Reverse slice → chronological order
  4. Send {"event":"HISTORY","trades":[...up to 1000 entries...]}
  5. Add to manager.active_connections
  6. Client now receives all live TRADE / DEPTH / CANCELED / FILLED / PORTFOLIO events
```

---

## 5. Redis Key Reference

| Key | Type | Writer | Reader | Purpose |
|---|---|---|---|---|
| `incoming_orders` | List | `api_gateway`, `market_generator` | `matching_engine` (BLPOP) | Order work queue |
| `market_updates` | Pub/Sub Channel | `matching_engine`, `portfolio_service` (PUBLISH) | `websocket_server`, `portfolio_service` (SUBSCRIBE) | Live event broadcast |
| `trade_history` | List (ring buffer) | `matching_engine` (LPUSH + LTRIM) | `websocket_server` (LRANGE) | Historical trades for chart seeding |
| `portfolio:{user_id}` | Hash | `api_gateway` (HSETNX on login), `portfolio_service` (HSET) | `api_gateway` (`GET /auth/me`), `portfolio_service` | Per-user cash, position, avg_cost, realized_pnl |

**Memory bounds**:
- `incoming_orders`: unbounded in theory; in practice drains as fast as it fills because `BLPOP` is
  always waiting. Under normal load it stays near-empty.
- `trade_history`: hard-capped at `TRADE_HISTORY_CAP` (default 2000) entries via `LTRIM` after
  every write. At ~80 trades/sec that is ~25 seconds of history.

---

## 6. Configuration & Environment Variables

Services load profile-based env files via `backend/env_loader.py`:
- local/dev: `backend/.env.local`
- deployment: `backend/.env.prod`
- optional legacy fallback: `backend/.env`

Copy `backend/.env.example` to both profile files and adjust values per environment.

| Variable | Default | Used by |
|---|---|---|
| `REDIS_HOST` | `localhost` | All services |
| `REDIS_PORT` | `6379` | All services |
| `REDIS_DB` | `0` | All services |
| `REDIS_PUBSUB_CHANNEL` | `market_updates` | Engine (PUBLISH), Broadcaster (SUBSCRIBE), Portfolio (SUBSCRIBE + PUBLISH) |
| `DEFAULT_SYMBOL` | `SYNTH` | Gateway, Generator |
| `JWT_SECRET` | (see `.env.example`) | API Gateway (sign/verify JWTs) |
| `STARTING_CAPITAL` | `100000` | API Gateway (initial `cash` on first login), Portfolio (defaults when hash missing) |
| `GATEWAY_PORT` | `8080` | API Gateway |
| `BROADCASTER_PORT` | `8000` | WebSocket Broadcaster |
| `WS_HISTORY_LIMIT` | `1000` | Broadcaster (max trades sent to new client) |
| `TRADE_HISTORY_CAP` | `2000` | Engine (max entries in `trade_history` list) |
| `ORDER_BOOK_DEPTH` | `10` | Engine (price levels per side in DEPTH event) |
| `MARKET_INITIAL_PRICE` | `150.0` | Generator (S₀) |
| `MARKET_MU` | `0.00005` | Generator (mean-reversion strength θ) |
| `MARKET_SIGMA` | `0.0015` | Generator (GBM volatility σ) |
| `MARKET_TICK_S` | `0.1` | Generator (sleep between ticks, seconds) |
| `PUSHGATEWAY_URL` | (unset) | Engine / Generator / Portfolio (push metrics) |
| `METRICS_PUSH_INTERVAL_SEC` | `10` | Engine / Generator / Portfolio (push cadence) |
| `BLPOP_TIMEOUT_SEC` | `1` | Matching Engine (periodic Pushgateway flush) |

Metrics export:
- API Gateway exposes `GET /metrics` (Prometheus job: `api_gateway`)
- WebSocket Broadcaster exposes `GET /metrics` (Prometheus job: `broadcaster`)
- Matching Engine / Market Generator / Portfolio Service push metrics to Pushgateway
  using `prometheus_client` (no HTTP `/metrics` server in those processes)
- Prometheus scrapes `redis_exporter`, the jobs above, and `pushgateway` (see repo root `prometheus.yml`).
- Grafana dashboards are **file-provisioned** from `grafana/` (see root `Readme.md` and `Deployment.md`).

### Structured JSON Logging

All five services share a single log formatter defined in **`backend/log_config.py`** (stdlib only, no
new dependencies). Each service calls `setup_logging("<service_name>")` once at module load, which
replaces the root logger's handler with a JSON-emitting `StreamHandler`. Every log line is a single
JSON object:

```json
{"timestamp": "2026-03-29T13:00:00", "level": "INFO", "service": "gateway", "logger": "root", "message": "Login: demo (...)"}
```

| Field | Description |
|---|---|
| `timestamp` | ISO-8601 local time of the log record |
| `level` | `DEBUG` / `INFO` / `WARNING` / `ERROR` / `CRITICAL` |
| `service` | Fixed per-process label (`gateway`, `engine`, `generator`, `portfolio`, `broadcaster`) |
| `logger` | Python logger name (usually `root`) |
| `message` | Human-readable log text; exception tracebacks appended inline if present |

Promtail (Docker socket discovery) reads these lines from container stdout, extracts `service` and
`level` as **Loki stream labels**, and replaces the raw JSON blob with just the `message` field for
clean display in Grafana. Non-JSON lines from infrastructure containers (Redis, Caddy) pass through
with only a `container` label.

The **Synthetic Bull — Logs** Grafana dashboard (`/grafana/d/nextbull-logs`) exposes:
- Log rate by service (bar chart)
- Error & Warning rate by service
- Service Log Explorer — filterable by `$service` and `$level` template variables
- All Container Logs — raw stream from every container including Redis, Caddy, Prometheus

---

## 7. Startup Order & Dependency Rules

```
1. redis-server                           # must be reachable before anything else
2. python3 backend/matching_engine.py     # must be consuming the queue BEFORE orders are pushed
3. python3 backend/market_generator.py    # start pushing orders only after engine is consuming
4. python3 backend/websocket_server.py   # subscribe to Pub/Sub channel
5. python3 backend/portfolio_service.py   # subscribe to Pub/Sub (can run alongside broadcaster)
6. python3 backend/api_gateway.py        # open HTTP API to external clients
```

**Why engine before generator?**  
If the generator starts first, it may push hundreds of orders into `incoming_orders` before the
engine connects. Those orders will eventually process correctly (BLPOP is durable), but the initial
burst can create an artificially large backlog and trigger memory warnings.
Starting the engine first means `BLPOP` is already waiting the instant the first order arrives.

**Why Redis first?**  
All services attempt a Redis connection at startup. `market_generator.py` explicitly calls
`redis_client.ping()` and exits with an error if Redis is unreachable. The others will crash on
their first Redis operation. Redis must be healthy before any Python process starts.

---

## 8. Known Edge Cases & Design Decisions

### Market order partial fills and remainder

**MARKET** orders execute against the opposite book up to a **slippage cap** (~5% through the best
price). If quantity remains, that remainder **rests** on the book at the cap price (behaving like a
limit for the unfilled portion). **`FILLED`** is published only when the order’s quantity reaches
zero. If the opposite side is **empty** on arrival, the order is **not** placed: it is removed from
`order_map` and **`CANCELED`** is published.

### Lazy-Deleted Order Accumulation

Canceled orders remain as ghost entries inside their price-level deques until the matching loop
encounters them. Under high-frequency cancel traffic, stale entries can accumulate in the book and
slow down the matching loop for that price level. A background garbage collection routine (not yet
implemented) should periodically walk the book and prune zero-quantity and canceled entries.

### Single-Threaded Engine

`matching_engine.py` runs in a single OS thread with no asyncio. This is intentional — it eliminates
all locking complexity and makes the order book state entirely deterministic. The Redis queue acts as
the serialization point; producers can be multi-threaded/async, but the engine processes one order
at a time in strict FIFO order.

### `trade_history` Chronological Direction

`LPUSH` always prepends, so `trade_history[0]` is always the **most recent** trade.
`LRANGE trade_history 0 N` therefore returns trades newest-first.
The broadcaster reverses this slice before sending so the React chart receives trades in
chronological (oldest-first) order for correct OHLCV aggregation.
Any code reading `trade_history` directly from Redis must account for this reversal.

---

## 9. How to Run

Typical local development: open **six terminals** (or run some processes under a process manager).

| Terminal | Command |
|---|---|
| 1 | `redis-server` (or your OS equivalent) |
| 2 | `python3 backend/matching_engine.py` |
| 3 | `python3 backend/market_generator.py` |
| 4 | `python3 backend/websocket_server.py` |
| 5 | `python3 backend/portfolio_service.py` |
| 6 | `python3 backend/api_gateway.py` |

Ensure `backend/.env.local` exists (copy from `backend/.env.example`). Order of terminals 4–6 is flexible
once Redis and the engine are up; the portfolio service only needs live `TRADE` traffic on Pub/Sub.

---

## 10. Roadmap

### Phase 3 — Auth & portfolio (DONE)

- JWT-based login, refresh cookie, and `GET /auth/me` with Redis-backed portfolio snapshot.
- Protected order API; `user_id` from JWT only.
- Portfolio service: `TRADE`-driven positions, `portfolio:{user_id}` hashes, `PORTFOLIO` WebSocket events.

*(FILLED notifications for order status are already implemented in the matching engine and
broadcaster; no separate “fill notifications” milestone.)*

### Phase 4 — Observability: structured logging + Loki (DONE)

- Shared `log_config.py` JSON formatter (zero new dependencies).
- All five services emit `{“timestamp”,”level”,”service”,”logger”,”message”}` JSON lines to stdout.
- Promtail Docker-socket discovery promotes `service` and `level` to Loki stream labels.
- Grafana **Synthetic Bull — Logs** dashboard: log rate, error rate, service explorer, all-container view.
