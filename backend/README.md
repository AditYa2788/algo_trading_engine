
# Backend — Critical Technical Documentation

This document is the authoritative reference for the **six** Python microservices that power the exchange.  
It covers what each script does, the exact Redis primitives it touches, and how they cooperate to move
an order from submission to a live WebSocket frame (and how trade streams become persisted OHLCV).

**How to run** (Docker Compose, dev overrides, URLs) lives in the repository root **[`Readme.md`](../Readme.md)** — not duplicated here.

---

## Table of Contents

1. [High-Level Architecture](#1-high-level-architecture)
2. [Redis as the Central Nervous System](#2-redis-as-the-central-nervous-system)
   - 2.4 [`history:ohlcv:*` — Redis Sorted Sets (OHLCV)](#24-historyohlcv--redis-sorted-sets-ohlcv)
   - 2.5 [Resetting Redis (fresh portfolios, orders, queues)](#25-resetting-redis-fresh-portfolios-orders-queues)
3. [Service-by-Service Reference](#3-service-by-service-reference)
   - 3.1 [Matching Engine (`matching_engine.py`)](#31-matching-engine-matching_enginepy)
   - 3.2 [Synthetic Market Generator (`market_generator.py`)](#32-synthetic-market-generator-market_generatorpy)
   - 3.3 [API Gateway (`api_gateway.py`)](#33-api-gateway-api_gatewaypy)
   - 3.4 [WebSocket Broadcaster (`websocket_server.py`)](#34-websocket-broadcaster-websocket_serverpy)
   - 3.5 [Portfolio Service (`portfolio_service.py`)](#35-portfolio-service-portfolio_servicepy)
   - 3.6 [Candle Builder (`candle_builder.py`)](#36-candle-builder-candle_builderpy)
4. [End-to-End Data Flow](#4-end-to-end-data-flow)
5. [Redis Key Reference](#5-redis-key-reference)
6. [Configuration & Environment Variables](#6-configuration--environment-variables)
7. [Startup Order, Docker Compose & Dependency Rules](#7-startup-order-docker-compose--dependency-rules)
8. [Known Edge Cases & Design Decisions](#8-known-edge-cases--design-decisions)

---

## 1. High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        PRODUCERS                                 │
│                                                                  │
│   ┌───────────────────┐       ┌──────────────────────────────┐  │
│   │  market_generator │       │       api_gateway            │  │
│   │  (synthetic flow) │       │  (FastAPI  :8080)            │  │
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
│              │  websocket_server     │ ──► ws://…:8000/ws/market │
│              │  (FastAPI  :8000)     │     (+ HISTORY on connect)│
│              └───────────────────────┘                           │
│                         ▲                                        │
│   Same channel also ────┴───► candle_builder → ZADD history:ohlcv:* │
│                                                CONSUMERS: React  │
└─────────────────────────────────────────────────────────────────┘
```

There are **two producer paths** into Redis:

| Producer | What it pushes | Redis operation |
|---|---|---|
| `market_generator.py` | Randomized synthetic Limit orders (BUY + SELL pairs) | `RPUSH incoming_orders` |
| `api_gateway.py` | Human/bot LIMIT/MARKET/CANCEL orders from the HTTP API | `RPUSH incoming_orders` |

There is exactly **one consumer** of the queue: `matching_engine.py`.  
After matching, it fans out results over **one Pub/Sub channel** consumed by `websocket_server.py`,
`portfolio_service.py`, and `candle_builder.py`. The portfolio service updates per-user Redis hashes
and publishes `PORTFOLIO` snapshots; the candle builder persists multi-resolution OHLCV into sorted
sets for `GET /api/history`.

---

## 2. Redis as the Central Nervous System

The system uses **lists, pub/sub, sorted sets, strings, and hashes** (see §5), each with a distinct role:

### 2.1 `incoming_orders` — Redis List (Work Queue)

**Purpose**: Decouples order ingestion from order execution.  
**Write** (both producers): `RPUSH incoming_orders <json>`  
**Read** (engine only): `BLPOP incoming_orders <timeout>` — default timeout **`BLPOP_TIMEOUT_SEC`** (1 s). When
the timeout elapses with no work, the loop still runs: it may execute **`_prune_book()`** (TTL + ghost
cleanup) on **`SWEEP_INTERVAL_S`** cadence and push metrics to Pushgateway. When an item arrives, it is
popped from the left.

Because RPUSH appends to the right and BLPOP consumes from the left, this forms a strict FIFO queue.
The engine is not a single unbounded block forever: the timeout wake keeps sweeps and metrics alive
with minimal CPU.

### 2.2 `market_updates` — Redis Pub/Sub Channel

**Purpose**: Broadcast real-time engine events (trades, depth snapshots, cancellations) to any number of
WebSocket connections without the engine needing to know how many clients exist.  
**Publish** (engine + portfolio): `PUBLISH market_updates <json>`  
**Subscribe**:
- **Broadcaster** (`redis.asyncio`): `pubsub.subscribe(...)` then **`get_message(timeout=1.0)`** polling (see §3.4).
- **Portfolio** and **candle builder** (sync `redis`): **`pubsub.listen()`** blocking loops (see §3.5–3.6).

The following event types flow through this channel (non-exhaustive; the engine and portfolio
service may emit additional shapes):

| `event` field | Payload fields | When emitted |
|---|---|---|
| `TRADE` | `price`, `volume`, `buyer_id`, `seller_id`, `ts` | Every matched trade |
| `DEPTH` | `bids[]`, `asks[]` | After book-changing activity, **throttled** (at most once per **`DEPTH_THROTTLE_S`**, default 0.1 s) |
| `CANCELED` | `order_id` | After a successful cancel |
| `FILLED` | `order_id`, `user_id`, `side` | When a resting or taker order is fully filled |
| `PORTFOLIO` | `user_id`, `cash`, `position`, `avg_cost`, `realized_pnl`, `held` | Full snapshot after a portfolio-affecting trade or hold change (see §3.5) |

### 2.3 `trade_history` — Redis List (Persistent Ring Buffer)

**Purpose**: Store the last N trades so new WebSocket clients can receive a fully-seeded chart without
waiting for live trades to accumulate.  
**Write** (engine): `LPUSH trade_history <json>` followed immediately by `LTRIM trade_history 0 1999`  
**Read** (broadcaster): `LRANGE trade_history 0 WS_HISTORY_LIMIT-1` — fetched once per new client connection
(default limit 1000 → indices `0..999`).

Because `LPUSH` prepends, the list is always newest-first. The broadcaster reverses the slice before
sending so the client receives trades in chronological order.

### 2.4 `history:ohlcv:*` — Redis Sorted Sets (OHLCV)

**Purpose**: Durable, queryable candlesticks for the chart REST API.  
**Writer**: `candle_builder.py` — on each finalized bar, `ZADD` with **score** = bar open unix time `t` and
**member** = JSON candle string (redis-py: `zadd(key, {json.dumps(candle): t})`).  
**Reader**: `api_gateway.py` — `ZRANGEBYSCORE` on `GET /api/history`

There is one key per resolution (`1s`, `5s`, `15s`, `1m`, `5m`, `15m`, `1h`). Each member is a JSON
object `{"t","o","h","l","c","v"}`; the **score** equals the bar open time `t`, so time-range queries are
efficient. Old members are pruned on finalize according to per-resolution **retention** (see §3.6 and
`CANDLE_RETAIN_*` in §6).

### 2.5 Resetting Redis (fresh portfolios, orders, queues)

All exchange state lives in Redis: the order queue, pub/sub is ephemeral, but **hashes and lists**
(portfolios, `user_orders:*`, `order:*`, `order_hold:*`, `trade_history`, `history:ohlcv:*`, etc.) persist until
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

After `FLUSHDB`, restart or let services reconnect; the matching engine’s in-memory LOB is empty until
new orders arrive. **Portfolio rows** are re-created on the next **`GET /auth/me`** or **`POST /api/orders`**
(idempotent `HSETNX` via `_ensure_portfolio_seeded`), not only on login — so a session that still has a JWT
after a flush does not show “$100k” in the UI while `HOLD_SCRIPT` sees `$0` cash.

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
self.order_map = {}   # dict[order_id_str → order_dict]         — O(1) active-order lookup
self.bid_qty  = {}   # dict[price_float → float]               — total resting bid qty per level
self.ask_qty  = {}   # dict[price_float → float]               — total resting ask qty per level
```

`bids` and `asks` hold FIFO `deque`s per price. **`bid_qty` / `ask_qty`** are updated on every rest, fill,
and cancel so **`broadcast_depth()`** can build the top-`ORDER_BOOK_DEPTH` levels with heap extracts
without scanning every deque entry.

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
        │                    _maybe_broadcast_depth()
        │
        └── action == "CANCEL" ──► cancel_order()   ← O(1): status, level qty, del order_map, PUBLISH
                                        │
                                   _maybe_broadcast_depth()   ← throttled DEPTH
```

#### Price-Time Priority

For a BUY order arriving as taker:
1. `sorted(self.asks.keys())` — prices iterated lowest-first (best ask first).
2. At each price level, `ask_queue[0]` is the oldest resting order (FIFO).
3. Execution stops when `ask_price > buy_price` or `remaining_qty == 0`. **LIMIT** orders use the
   submitted limit as `buy_price`. **MARKET** buy: the JSON **`price`** field is the **slippage cap**
   (API gateway sets it to ~+5% vs latest `trade_history` or `MARKET_INITIAL_PRICE` before enqueueing;
   synthetic generator traffic may omit it, in which case the engine falls back to ~**5% above the best
   ask**). Asks above the cap are not consumed. Unfilled quantity **rests on the bid** at that cap.

For a SELL **MARKET** taker, the mirror applies: cap is ~−5% vs reference when `price` is absent in the
payload, otherwise the payload’s cap; remainder can rest on the ask side.

**Empty opposite book (MARKET only):** if there are no asks (buy) or no bids (sell), the engine cannot
derive a protection price. The order is **removed from `order_map`** and a **`CANCELED`** event is
published so clients and metrics do not retain a ghost order.

#### Cancellations, ghosts, and TTL sweep

`cancel_order()` is **O(1)** for active orders: it sets `status = "CANCELED"`, subtracts the order’s
**remaining** quantity from **`bid_qty` / `ask_qty`**, **`del`s `order_map[order_id]`**, publishes
`CANCELED`, then **`_maybe_broadcast_depth()`** (throttled).

The canceled dict may still sit in a price-level deque until a matcher **`popleft`s** it (status check)
or **`_prune_book()`** removes it. **`_prune_book()`** runs every **`SWEEP_INTERVAL_S`**: it drops deque
entries that are canceled **or** no longer in `order_map`, and expires resting orders by age: orders
with a **`user_id`** use **`USER_ORDER_TTL_S`** (default 24 h); synthetic quotes (no `user_id`) use
**`ORDER_TTL_S`** (default 60 s). For synthetic TTL backlog, each sweep **finalizes** only a **random
fraction** of expired synth orders (constants `SYNTH_TTL_PURGE_FRACTION_*` in code) and leaves the rest
on the book until the next sweep, avoiding a single cliff in depth.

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

#### Stale-quote cancellation (rate-agnostic)

Each tick, orders in a local **`resting_orders`** map that exceed **`max_order_age`** or drift more than
**`max_price_distance`** from the current reference become **eligible** for cancel. Only a **random
fraction** of eligible IDs (between **`CANCEL_FRACTION_OF_ELIGIBLE_MIN`** and **`CANCEL_FRACTION_OF_ELIGIBLE_MAX`**
in code) is
actually canceled, so a burst of stale quotes is not all removed at once. Tracker entries older than
**`max_order_age * TRACKER_ENTRY_MAX_AGE_MULT`** are dropped locally (no cancel message) so the map
does not grow without bound when fills are not reflected in that dict.

#### Throughput

With `MARKET_TICK_S=0.1` and `num_orders = random.randint(2, 6)` (mean ~4), the generator pushes
~80 orders per second into the queue, comfortably within the 50-100 target.

---

### 3.3 API Gateway (`api_gateway.py`)

**Role**: The only HTTP entry point for human users (and optional bots). Validates credentials (JWT),
enriches orders with a verified `user_id` from the token, and queues orders without ever touching the
matching engine directly. Serves **historical OHLCV** from Redis sorted sets populated by
`candle_builder.py`.

**Port**: `8080` (configurable via `GATEWAY_PORT`)  
**Framework**: FastAPI + Uvicorn (async I/O, single process)

**Redis**: Prefers the **Unix domain socket** `/var/run/redis/redis.sock` when the socket exists (Docker
Compose mounts a shared volume); otherwise connects via `REDIS_HOST`/`REDIS_PORT` TCP.

#### Authentication

- **JWT access tokens** (15-minute lifetime) are returned in JSON from `POST /auth/login` and
  `POST /auth/refresh`. Clients send them as `Authorization: Bearer <token>` on protected routes.
- **Refresh tokens** (7-day lifetime) are issued as an **httpOnly** cookie (`refresh_token`, path
  `/auth`) so the browser can obtain new access tokens without storing long-lived secrets in JS.
- **`user_id` is taken only from the JWT `sub` claim** via `Depends(get_current_user)` — request
  bodies cannot spoof identity on order endpoints.
- **Pre-seeded users** (passwords stored as SHA-256 digests in an in-memory dict): `demo` / `demo123`,
  `judge` / `judge123`, `bot` / `bot123`. Each maps to a stable UUID-style `user_id`.
- On **login**, **`GET /auth/me`**, and **`POST /api/orders`**, the gateway calls **`_ensure_portfolio_seeded`**
  (same `HSETNX` fields: `cash`, `position`, `avg_cost`, `realized_pnl`, **`held`**) so a missing hash
  after **`FLUSHDB`** or a refresh-only session is recreated before reads or **`HOLD_SCRIPT`**.
- **`JWT_SECRET`** is configurable via environment (see §6). Initial **`cash`** on first login uses the
  gateway’s built-in starting balance constant (aligned with `100_000` unless you change the code);
  **`STARTING_CAPITAL`** in `.env` is read by **`portfolio_service.py`** when a hash field is missing.

#### Endpoints

| Method | Path | Auth | Payload / notes | Effect |
|---|---|---|---|---|
| `POST` | `/auth/login` | — | `{"username", "password"}` | Validates credentials; returns `access_token`, `user_id`, `username`; sets refresh cookie; `HSETNX` portfolio hash if new |
| `POST` | `/auth/refresh` | Cookie `refresh_token` | — | Issues a new access token (same `sub` / `username`) |
| `GET` | `/auth/me` | Bearer | — | Returns `user_id`, `username`, and current `portfolio` from Redis hash `portfolio:{user_id}` |
| `POST` | `/api/orders` | Bearer | `OrderRequest` JSON body | Sets `user_id` from JWT `sub`; runs `HOLD_SCRIPT` (BUY notional or SELL short margin); may set `order_hold:`; RPUSHes to `incoming_orders`; persists to `order:{id}` + `user_orders:{uid}`; returns `order_id`, `timestamp`. Insufficient cash/margin → 400 with structured JSON (see Cash hold) |
| `GET` | `/api/orders` | Bearer | — | Returns last 100 orders for the authenticated user from Redis (`user_orders:{uid}` → `order:{id}`) |
| `GET` | `/api/history` | — | Query: `symbol`, `resolution`, optional `start`/`end` unix seconds | Returns OHLCV candles from `history:ohlcv:{resolution}` via `ZRANGEBYSCORE`. No auth (public market data). Default look-back when `start≤0` matches candle retention (see §3.6). Response capped at 5000 candles. |
| `GET` | `/healthz` | — | — | Liveness probe; increments a Prometheus counter |
| `GET` | `/metrics` | — | — | Prometheus scrape target for gateway-specific counters/histograms |
| `DELETE` | `/api/orders/{order_id}` | Bearer | — | RPUSHes `action=CANCEL` with `user_id` from JWT to `incoming_orders` |

#### Cash hold Lua script (`HOLD_SCRIPT`)

Before RPUSHing any order, the gateway runs one atomic **`EVAL`** on `portfolio:{user_id}`:

- **`BUY`**: split **`qty`** into **`cover_qty`** (closing a short, when `position < 0`) and **`long_qty`**
  (the rest). Reserve **`price * long_qty`** for net-new long size. For the cover leg, reserve
  **`max(0, cover_qty * (price - 2 * avg_cost))`** when that is **positive** (incremental cash need
  aligned with `portfolio_service.apply_buy`); when it is **zero or negative** (flat/profitable cover),
  reserve **`price * cover_qty`** so concurrent BUYs cannot both pass with zero hold. **LIMIT** uses the
  limit price; **MARKET** uses the gateway’s computed cap. Check uses **`cash - held`** in **1e-4**
  dollar integer units (`to_units`).
- **`SELL`**: if the user would go **short** (`qty` beyond current long `position`), reserve
  **`price * short_qty`** against the same available-cash check; pure long reductions / flattens use
  **`hold_amount = 0`** (no hold row).

On success, `HINCRBYFLOAT held` by the computed amount. On failure, returns **HTTP 400** with:

```json
{
  "message":       "Insufficient available cash/margin for this order",
  "cash":          95000.0,
  "held":          5000.0,
  "available":     90000.0,
  "required_hold": 10000.0
}
```

The full script lives in **`api_gateway.py`** (`HOLD_SCRIPT`). A `WARNING` log is emitted on rejection.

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

Browsers reject credentialed requests when `Access-Control-Allow-Origin` is `*`. The gateway uses
`allow_origin_regex` (not a wildcard origin) with **`allow_credentials=True`** so the SPA can call
`/auth/login` and `/auth/refresh` with cookies.

Default regex: `https?://(localhost|127\.0\.0\.1)(:\d+)?` — matches local Vite and similar dev servers.
Override with **`CORS_ALLOW_ORIGIN_REGEX`** for production hostnames (see §6).

---

### 3.4 WebSocket Broadcaster (`websocket_server.py`)

**Role**: Subscribes to the `market_updates` Pub/Sub channel and fans out every engine event to all
connected browser clients. Also serves historical trade data to newly connected clients.

**Port**: `8000` (configurable via `BROADCASTER_PORT`)  
**Endpoint**: `ws://localhost:8000/ws/market`

#### History-First Connect Protocol

The **`/ws/market`** handler **`accept()`**s, sends **`HISTORY`** (or skips if the tape is empty), **`add()`**s
the socket to the manager, then loops on **`receive_text()`** with a **30 s** timeout to detect dead peers
without relying on OS TCP keepalive alone.

When a new client opens the WebSocket, the server follows a strict two-step sequence:

```
Step 1:  LRANGE trade_history 0 (WS_HISTORY_LIMIT - 1)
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
`asyncio.gather()` so a slow or stalling client never delays delivery to the others. Failed sends
increment a Prometheus error counter and **`remove()`** the socket:

```python
async def broadcast(self, message: str):
    async def send_to(ws: WebSocket):
        try:
            await ws.send_text(message)
        except Exception as e:
            logging.error(f"Broadcast failed for a client: {e}")
            BROADCASTER_BROADCAST_ERRORS_TOTAL.inc()
            self.remove(ws)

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

**Cash hold release & persisted orders**: On **`FILLED`** and **`CANCELED`**, updates **`order:{order_id}`**
status in Redis (`filled` / `canceled`) when the key exists, then reads **`order_hold:{order_id}`** (set by
the gateway when **`held`** was increased). If present, decrements **`held`**, deletes the hold key, and
publishes a **`PORTFOLIO`** snapshot (publish-only path when the hash was updated via `HINCRBYFLOAT`).

**Pub/Sub**: After each **`TRADE`**-driven portfolio change, pipelined **`HSET`** + **`PORTFOLIO`** publish.
Hold releases use **`_publish_portfolio`** after adjusting **`held`**. All **`PORTFOLIO`** payloads are full
snapshots (not deltas), including **`held`**.

Portfolio math (cash/position/avg_cost/realized_pnl) is driven off **`TRADE`** legs for **`KNOWN_USERS`**;
hold accounting and order status sync are driven off **`FILLED`**/**`CANCELED`** events.

**Implementation**: Synchronous `redis` client in a dedicated process — it does not participate in the
matching engine's single-threaded execution model.

---

### 3.6 Candle Builder (`candle_builder.py`)

**Role**: Subscribes synchronously to the same `market_updates` Pub/Sub channel, filters **`TRADE`**
events, and maintains **in-memory open candles** for seven resolutions (1s through 1h). When a trade
rolls into a new time bucket, the previous candle is **finalized**: `ZADD` to the matching
`history:ohlcv:<suffix>` sorted set and **retention pruning** via `ZREMRANGEBYSCORE`.

**Resolutions & keys**: `history:ohlcv:1s` … `history:ohlcv:1h` (see file header in `candle_builder.py`).

**Retention**: Defaults favor shorter retention for dense bars and longer for 1m+ (e.g. 90d for 1h).
Each interval can be overridden with **`CANDLE_RETAIN_*`** environment variables (seconds of history
to keep behind the latest finalized bar).

**Redis**: Uses the same Unix-socket-first connection pattern as other backend workers when
`/var/run/redis/redis.sock` exists.

**Implementation note**: This process uses blocking `pubsub.listen()` on the synchronous `redis` client
(unlike the broadcaster’s async `get_message` polling). Only `TRADE` payloads drive candles; other
event types are ignored.

---

## 4. End-to-End Data Flow

### Path A — Synthetic Market Order

```
market_generator.py
  1. calculate_next_price()   → new mean-reverting log-price step S_t
  2. generate_orders(S_t)     → list of BUY/SELL dicts
  3. RPUSH incoming_orders    (one RPUSH per order)

matching_engine.py
  4. BLPOP incoming_orders    → wakes from sleep, pops oldest order
  5. place_order()            → match_buy() or match_sell()
  6. execute_trade(..., buyer_id, seller_id)
       ├── PUBLISH market_updates  {"event":"TRADE","price":...,"volume":...,"buyer_id":...,"seller_id":...}
       └── LPUSH trade_history     {"price":...,"volume":...,"ts":...}
     _publish_filled() as needed → {"event":"FILLED","order_id":...,"user_id":...,"side":...}
  7. _maybe_broadcast_depth()  (throttled — may skip if within DEPTH_THROTTLE_S)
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
  6. HOLD_SCRIPT: atomic cash/held/position check; HINCRBYFLOAT held when hold_amount > 0
     (BUY full notional; SELL only for short-extension leg). → 400 with structured JSON if insufficient
     SET order_hold:{order_id} when hold_amount > 0 EX 86400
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
  4. O(1): status CANCELED, adjust bid_qty/ask_qty, del order_map[order_id], PUBLISH CANCELED
  5. _maybe_broadcast_depth()  (throttled DEPTH)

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
  2. LRANGE trade_history 0 (WS_HISTORY_LIMIT - 1)   (newest-first from Redis)
  3. Reverse slice → chronological order
  4. Send {"event":"HISTORY","trades":[...up to WS_HISTORY_LIMIT entries...]}
  5. Add to manager.active_connections
  6. Client now receives all live TRADE / DEPTH / CANCELED / FILLED / PORTFOLIO events
```

In production behind **Caddy**, the WebSocket URL is same-origin (for example `ws://localhost/ws/market` or `wss://…/ws/market`), not `localhost:8000` directly.

### Path E — REST OHLCV (`GET /api/history`)

```
candle_builder.py (continuous)
  1. SUBSCRIBE market_updates → on TRADE, update in-memory candles per resolution
  2. On bucket rollover: ZADD history:ohlcv:{resolution}, ZREMRANGEBYSCORE prune old scores

Frontend or API client
  3. GET /api/history?resolution=1m&start=<unix>&end=<unix>   (no JWT required)

api_gateway.py
  4. ZRANGEBYSCORE on history:ohlcv:1m → JSON { symbol, resolution, data: [ {t,o,h,l,c,v}, ... ] }
```

This path is **independent** of the WebSocket `HISTORY` frame (Path D): the list `trade_history` seeds
the live tape; sorted sets seed **aggregated** candles for arbitrary intervals and look-back windows.

---

## 5. Redis Key Reference

| Key | Type | Writer | Reader | Purpose |
|---|---|---|---|---|
| `incoming_orders` | List | `api_gateway`, `market_generator` | `matching_engine` (BLPOP) | Order work queue |
| `market_updates` | Pub/Sub Channel | `matching_engine`, `portfolio_service` (PUBLISH) | `websocket_server`, `portfolio_service`, `candle_builder` (SUBSCRIBE) | Live event broadcast |
| `trade_history` | List (ring buffer) | `matching_engine` (LPUSH + LTRIM) | `websocket_server` (LRANGE) | Raw trade tape for WebSocket `HISTORY` on connect |
| `history:ohlcv:{resolution}` | Sorted set (ZSET) | `candle_builder` (ZADD + prune) | `api_gateway` (`GET /api/history`) | OHLCV candles; score = bar open unix time |
| `portfolio:{user_id}` | Hash | `api_gateway` (`_ensure_portfolio_seeded` + hold path), `portfolio_service` (HSET) | `api_gateway` (`GET /auth/me`), `portfolio_service` | `cash`, `position`, `avg_cost`, `realized_pnl`, `held` |
| `order_hold:{order_id}` | String (JSON, TTL) | `api_gateway` (SET on BUY LIMIT) | `portfolio_service` (GET/DEL on FILLED/CANCELED) | Reserved amount for hold release |
| `order:{order_id}` | String (JSON, TTL) | `api_gateway` | `api_gateway` (`GET /api/orders`), `portfolio_service` (status updates) | Full order record |
| `user_orders:{user_id}` | List (capped) | `api_gateway` (LPUSH) | `api_gateway` (`GET /api/orders`) | Last ~100 order IDs for listing |

**Memory bounds**:
- `incoming_orders`: unbounded in theory; in practice drains as fast as it fills because `BLPOP` is
  always waiting. Under normal load it stays near-empty.
- `trade_history`: hard-capped at `TRADE_HISTORY_CAP` (default 2000) entries via `LTRIM` after
  every write. At ~80 trades/sec that is ~25 seconds of history.
- `history:ohlcv:*`: bounded by **per-resolution retention** in `candle_builder` (pruned on each
  finalized candle). Dense resolutions (1s–15s) default to ~24h; higher timeframes default to days–weeks.

---

## 6. Configuration & Environment Variables

Services load profile-based env files via `backend/env_loader.py`:

1. **`backend/.env.<BACKEND_ENV>`** — **`BACKEND_ENV`** defaults to **`local`** when unset (e.g. **`backend/.env.prod`** when `BACKEND_ENV=prod` inside that file or in the process env).
2. Optional **`backend/.env`** (gitignored) — legacy local override; does not override variables already set in the process.

**`backend/.env.prod`** is tracked in git for Docker defaults. Root **`.env`** sets **`BACKEND_ENV_FILE`**
(default `./backend/.env.prod`) for Compose `env_file` injection.

| Variable | Default | Used by |
|---|---|---|
| `BACKEND_ENV` | `local` (when unset before load) | `env_loader` — which **`backend/.env.<profile>`** file to load |
| `REDIS_HOST` | `localhost` | All services (TCP fallback when Unix socket absent) |
| `REDIS_PORT` | `6379` | All services |
| `REDIS_DB` | `0` | All services |
| `REDIS_PUBSUB_CHANNEL` | `market_updates` | Engine (PUBLISH), Broadcaster / Portfolio / Candle builder (SUBSCRIBE), Portfolio (PUBLISH) |
| `CORS_ALLOW_ORIGIN_REGEX` | local dev regex | API Gateway — CORS `allow_origin_regex` for credentialed browser calls |
| `DEFAULT_SYMBOL` | `SYNTH` | Gateway (`/api/history` default symbol param), Generator |
| `JWT_SECRET` | (see `backend/.env.prod`) | API Gateway (sign/verify JWTs) |
| `STARTING_CAPITAL` | `100000` | Portfolio service (defaults when hash missing); gateway seeds first login with the same nominal value (see `api_gateway.py` constant) |
| `GATEWAY_PORT` | `8080` | API Gateway |
| `BROADCASTER_PORT` | `8000` | WebSocket Broadcaster |
| `WS_HISTORY_LIMIT` | `1000` | Broadcaster (max trades sent to new client) |
| `TRADE_HISTORY_CAP` | `2000` | Engine (max entries in `trade_history` list) |
| `ORDER_BOOK_DEPTH` | `10` | Engine (price levels per side in DEPTH event) |
| `DEPTH_THROTTLE_S` | `0.1` | Engine — minimum seconds between DEPTH publishes |
| `ORDER_TTL_S` | `60` | Engine — max resting age for **synthetic** orders (no `user_id`) before TTL sweep |
| `USER_ORDER_TTL_S` | `86400` | Engine — max resting age for **API** orders (with `user_id`), default 24 h |
| `SWEEP_INTERVAL_S` | `5` | Engine — seconds between `_prune_book()` passes |
| `MARKET_INITIAL_PRICE` | `150.0` | Generator (S₀); Gateway (fallback reference price when recent trade history is empty) |
| `MARKET_MU` | `0.00005` | Generator (mean-reversion strength θ) |
| `MARKET_SIGMA` | `0.0015` | Generator (volatility σ) |
| `MARKET_TICK_S` | `0.1` | Generator (sleep between ticks, seconds) |
| `CANDLE_RETAIN_1S` … `CANDLE_RETAIN_1H` | (see `candle_builder.py`) | Candle builder — seconds of history to retain per resolution |
| `PUSHGATEWAY_URL` | (unset) | Engine / Generator / Portfolio (push metrics) |
| `METRICS_PUSH_INTERVAL_SEC` | `10` | Engine / Generator / Portfolio (push cadence) |
| `BLPOP_TIMEOUT_SEC` | `1` | Matching Engine (periodic Pushgateway flush) |

**Unix socket (Docker)**: When `/var/run/redis/redis.sock` exists inside the container, gateway,
broadcaster, engine, generator, portfolio, and candle builder **prefer that path** (shared volume from
Compose) instead of TCP — same logical `REDIS_DB`, lower latency than routing through the bridge.

Metrics export:
- API Gateway exposes `GET /metrics` (Prometheus job: `api_gateway`)
- WebSocket Broadcaster exposes `GET /metrics` (Prometheus job: `broadcaster`)
- Matching Engine / Market Generator / Portfolio Service push metrics to Pushgateway
  using `prometheus_client` (no HTTP `/metrics` server in those processes)
- Prometheus scrapes the **`redis`** job (`redis_exporter:9121`), **`api_gateway`**, **`broadcaster`**, and **`pushgateway`** (see repo root `prometheus.yml`).
- Grafana dashboards are **file-provisioned** from `grafana/` (see repo root documentation).

### Structured JSON Logging

All six backend processes share a single log formatter defined in **`backend/log_config.py`** (stdlib only, no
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
| `service` | Fixed per-process label (`gateway`, `engine`, `generator`, `portfolio`, `broadcaster`, `candle_builder`) |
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

## 7. Startup Order, Docker Compose & Dependency Rules

### 7.1 Local process order (without Compose)

```
1. redis-server
2. python3 backend/matching_engine.py
3. python3 backend/market_generator.py
4. python3 backend/websocket_server.py
5. python3 backend/portfolio_service.py
6. python3 backend/candle_builder.py
7. python3 backend/api_gateway.py
```

**Why engine before generator?**  
If the generator starts first, it may push a large backlog into `incoming_orders` before the engine
consumes. `BLPOP` is durable, but the burst can stress memory; starting the engine first avoids that.

**Why Redis first?**  
`market_generator.py` calls `ping()` and exits if Redis is unreachable; other processes fail on first
Redis use.

### 7.2 Root `docker-compose.yml` (authoritative layout)

Compose lives at the **repository root** (not under `backend/`). Backend containers share the
**`redis_socket`** named volume so **`/var/run/redis/redis.sock`** is available inside **`redis`** and
all Python services (see §6). The **`redis`** service also **`expose`s port 6379** on **`internal_net`**
for **`redis_exporter`** (`REDIS_ADDR=redis://redis:6379`); nothing maps **`:6379`** to the host by default.

| Service (compose key) | Role | Typical `depends_on` |
|---|---|---|
| `redis` | Redis 7 + AOF + Unix socket | — |
| `engine` | `python matching_engine.py` | `redis` healthy |
| `generator` | `python market_generator.py` | `redis` healthy, `engine` started |
| `portfolio` | `python portfolio_service.py` | `redis` healthy, `engine` started |
| `candle_builder` | `python candle_builder.py` | `redis` healthy, `engine` started |
| `gateway` | `uvicorn api_gateway:app :8080` | `redis` healthy |
| `broadcaster` | `uvicorn websocket_server:app :8000` | `redis` healthy |
| `caddy` | Edge proxy + static SPA | `gateway`, `broadcaster`, `grafana` |
| `loki`, `promtail`, `prometheus`, `pushgateway`, `redis_exporter`, `grafana` | Observability | see compose file |

**Environment injection**: each backend service uses **`env_file: ${BACKEND_ENV_FILE:-./backend/.env.prod}`** —
override in root **`.env`** (e.g. another file path) or use a gitignored **`backend/.env`** for host-only overrides.

### 7.3 `docker-compose.dev.yml` (override only)

Merges with the base file: **`engine` / `generator` / `portfolio` / `candle_builder`** use **`watchfiles`**
and a **`./backend:/app`** bind mount; **`gateway` / `broadcaster`** use **`uvicorn --reload`**; **`caddy`**
mounts **`Caddyfile.dev`** and proxies **`/`** to **`frontend:5173`** (Bun + Vite, **`./frontend:/app`**)
so the browser uses **port 80** with HMR; **`VITE_SAME_ORIGIN_DEV`** keeps API/WS on **`/api`** and **`/ws`**
through Caddy. The base stack still runs unless you scale it down — see **[`Readme.md`](../Readme.md)**.

---

## 8. Known Edge Cases & Design Decisions

### Market order partial fills and remainder

**MARKET** orders execute against the opposite book up to a **slippage cap** carried in the order’s
**`price`** field when the gateway (or generator) supplies it; otherwise the engine falls back to ~±5%
from the best quote (see §3.1). Remainder **rests** at that cap. **`FILLED`** fires only when quantity
reaches zero. Empty opposite book on arrival → **`order_map`** removal and **`CANCELED`**.

### Ghost deque entries after cancel / TTL

Canceled orders are removed from **`order_map`** immediately, but the dict may remain in a deque until
the matcher or **`_prune_book()`** removes it. Periodic **`_prune_book()`** (see §3.1) limits how long
ghosts and expired resting orders survive without a dedicated manual GC milestone.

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
