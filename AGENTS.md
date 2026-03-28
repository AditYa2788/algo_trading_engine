# AGENTS.md — Codebase Context for AI Agents

This file gives AI coding agents the critical context needed to work on Project Synthetic-Bull
without reading every file from scratch.

---

## What This Project Is

A fully self-contained real-time simulated stock/crypto exchange. No external data. The market
is generated internally via a stochastic price process (mean reversion + volatility). Five Python microservices communicate
through Redis. A React frontend renders the live terminal.

---

## Architecture in One Paragraph

The **Synthetic Market Generator** pushes ~80 JSON order objects/second into a Redis List
(`incoming_orders`). The **API Gateway** (FastAPI, port 8080 inside Docker; browsers hit `/api` and
`/auth` on **Caddy :80** in compose) authenticates users via JWT, validates orders, reserves cash for
BUY LIMIT orders, and pushes them to the same list. The **Matching Engine** (single-threaded Python
worker) `BLPOP`s from that list and matches orders against an in-memory Limit Order Book using
Price-Time priority. **MARKET** orders use a slippage cap (~5% through the book); remainder can rest;
if the book is empty on arrival, the order is removed from `order_map` and **CANCELED** is published.
On every match or cancel, the engine `PUBLISH`es to Redis Pub/Sub (`market_updates`). The **Portfolio
Service** subscribes and maintains per-user cash, position, and P&L in Redis — it also releases cash
holds on FILLED/CANCELED events. The **WebSocket Broadcaster** (FastAPI, port 8000 internally; clients
use **`/ws/market`** on the same host as the SPA) fans out events. The **React Terminal** (Vite
`:5173` in dev; static files via Caddy in Docker) uses Zustand stores. **Grafana** is served under
**`/grafana/`** with provisioning in `grafana/` (Prometheus datasource UID **`nextbull-prometheus`**).

---

## File Map — Where Things Live

```
backend/matching_engine.py   — OrderBook class: place_order, match_buy, match_sell,
                                cancel_order, execute_trade, _publish_filled, broadcast_depth;
                                MARKET slippage cap + remainder resting; empty-book MARKET → CANCELED
backend/market_generator.py  — SyntheticMarketGenerator: mean-reverting price step,
                                generate_orders (~70% maker / 30% taker), Pushgateway metrics, run loop
backend/api_gateway.py       — FastAPI: JWT auth (login/refresh/me), order placement with
                                cash hold (HOLD_SCRIPT Lua), cancel, GET /api/orders,
                                persists orders to order:{id} + user_orders:{uid} in Redis
backend/portfolio_service.py — Subscribes to TRADE/FILLED/CANCELED events. Updates cash,
                                position, avg_cost, realized_pnl, held in Redis. Publishes
                                PORTFOLIO events back to market_updates.
backend/websocket_server.py  — ConnectionManager, redis_listener, /ws/market endpoint
backend/.env.example         — Backend env template
backend/.env.local           — Backend local/dev profile
backend/.env.prod            — Backend deployment profile

frontend/src/store/
  authStore.ts               — Zustand: login, logout, refresh, init (auto-restore session
                                from httpOnly refresh cookie on page load)
  marketStore.ts             — Zustand: WebSocket lifecycle, all market data slices,
                                startLiveMode / startTestMode, subscribeWithSelector
  orderStore.ts              — Zustand: orders[], placeOrder, cancelOrder, fetchOrders
                                (restores from server), _syncFilled, _syncCanceled,
                                pendingFilledIds, userOrderIds. Cross-store sub on authStore.
  portfolioStore.ts          — Zustand: cash, held, position, avgCost, realizedPnl,
                                fetchInitial, _sync. Cross-store subscriptions to
                                marketStore.lastPortfolio and authStore.accessToken.

frontend/src/components/
  CandlestickChart.tsx       — TradingView chart, allTradesRef buffer, 4-effect pipeline
  OrderBook.tsx              — Bid/ask depth grid from DEPTH events
  OrderPanel.tsx             — Order form + My Orders table with status badges
  PortfolioWidget.tsx        — Cash, Available, Reserved, Position, P&L display
  LoginPage.tsx              — Username/password form, calls authStore.login

frontend/src/hooks/
  useCandleAggregator.ts     — Aggregates lastTrade into in-progress OHLCV candle + volume bar
  useChartInit.ts            — Creates TradingView chart instance + candlestick + volume series

frontend/src/utils/
  chartAggregation.ts        — aggregateToCandles: pure function for OHLCV + volume bars
  envEndpoints.ts            — getApiBaseUrl / getWebSocketMarketUrl (prod same-origin vs dev localhost)
  logger.ts                  — wsLog, orderLog, candleLog, chartLog, testLog, authLog

grafana/
  provisioning/datasources/  — Prometheus (Synthetic Bull), uid nextbull-prometheus
  provisioning/dashboards/   — file provider → /etc/grafana/dashboards
  dashboards/                — synthetic-bull-overview.json (provisioned folder: Synthetic Bull)

frontend/src/types/market.ts — TradeEvent, DepthEvent, CancelEvent, FilledEvent,
                                PortfolioEvent (includes held), HistoryEvent, MarketEvent union
```

---

## Redis Keys

| Key | Type | Writer | Reader |
|---|---|---|---|
| `incoming_orders` | List | gateway, generator | engine (BLPOP) |
| `market_updates` | Pub/Sub channel | engine, portfolio_service | broadcaster, portfolio_service |
| `trade_history` | List (capped 2000) | engine (LPUSH+LTRIM) | broadcaster (LRANGE on connect) |
| `portfolio:{user_id}` | Hash | gateway (init + hold), portfolio_service (updates) | gateway (/auth/me), portfolio_service |
| `order_hold:{order_id}` | String (JSON, TTL 24h) | gateway (on BUY LIMIT) | portfolio_service (on FILLED/CANCELED) |
| `order:{order_id}` | String (JSON, TTL 24h) | gateway (on placement) | gateway (GET /api/orders), portfolio_service (status update) |
| `user_orders:{user_id}` | List (capped 100) | gateway (LPUSH on placement) | gateway (LRANGE for GET /api/orders) |

Portfolio hash fields: `cash`, `position`, `avg_cost`, `realized_pnl`, `held`

---

## Authentication Flow

1. `POST /auth/login` — validates credentials, returns `access_token` (15 min, JS memory) +
   sets `refresh_token` (7 day, httpOnly cookie, path=/auth).
2. `POST /auth/refresh` — reads httpOnly cookie, returns new access_token.
3. All `/api/*` endpoints use `Depends(get_current_user)` — extracts `user_id` from JWT `sub`.
4. **Session restore on refresh**: `authStore.init()` is called on App mount. It attempts
   `refresh()` using the httpOnly cookie. If successful, the user stays logged in.
5. Pre-seeded users with SHA-256 hashed passwords (demo, not production).

---

## Cash Hold (Order Reservation) System

When a user places a **BUY LIMIT** order:
1. Gateway runs an atomic Lua script (`HOLD_SCRIPT`) that checks `cash - held >= cost` and
   increments `held` in the portfolio hash.
2. Gateway stores `order_hold:{order_id}` → `{"user_id": "...", "amount": N}` with 24h TTL.
3. If the Redis queue push fails, the hold is rolled back.

When the order completes:
- **FILLED event**: Portfolio service reads `order_hold:{order_id}`, decrements `held`, deletes key.
- **CANCELED event**: Same flow — portfolio service releases the held amount.
- **TRADE events**: Cash is debited/credited per-trade as usual (independent of hold).

Frontend shows:
- **Cash**: total cash balance (changes per trade execution)
- **Available**: `cash - held` (what can be used for new orders)
- **Reserved**: `held` (only shown when > 0, amber colored)

MARKET orders and SELL orders do NOT create holds (MARKET has no known price, SELL shorts are allowed).

---

## WebSocket Event Types

All events share `{ "event": "<TYPE>", ...fields }`:

| Type | Fields | Direction |
|---|---|---|
| `HISTORY` | `trades: [{price, volume, ts}]` | server → client (once on connect) |
| `TRADE` | `price, volume, buyer_id?, seller_id?` | server → client (~80/sec) |
| `DEPTH` | `bids: [[price,qty]], asks: [[price,qty]]` | server → client (after every match) |
| `FILLED` | `order_id, user_id?, side?` | server → client (when order fully matched) |
| `CANCELED` | `order_id` | server → client (when cancel processed) |
| `PORTFOLIO` | `user_id, cash, position, avg_cost, realized_pnl, held` | server → client (after portfolio change) |

---

## Critical Implementation Details

### Matching Engine
- **Data structures**: `bids/asks = dict[float, deque[order_dict]]` — O(1) price lookup, FIFO
  at each level. `order_map = dict[order_id, order_dict]` — O(1) cancel lookup.
- **Lazy deletion**: cancel just flags `order_map[id]['status'] = "CANCELED"` and removes from
  map. Dead orders are skipped during matching when they reach the front of the queue.
- **Self-trade prevention**: before matching, taker skips maker orders with same `user_id`.
  Skipped orders are temporarily popleft'd into `stp_skipped` and restored with `appendleft`
  after the price level is processed.
- **FILLED events**: published after maker qty hits 0, and after taker loop when the taker is fully
  filled. Partial **MARKET** fills leave the remainder resting as a limit-style order (slippage cap);
  **FILLED** fires only when quantity goes to zero.
- **MARKET empty book**: if there is no opposite side to derive a protection price, the order is
  removed from `order_map` and **CANCELED** is published (no ghost entries).
- **Python version note**: type annotations in engine methods MUST NOT use `X | Y` union syntax
  (Python 3.10+ only). Use no annotation or `Optional[X]` from `typing`.

### API Gateway
- **Cash hold**: BUY LIMIT orders run a Lua script for atomic check-and-reserve. If the hold
  succeeds, `order_hold:{order_id}` is persisted. On queue push failure, the hold is rolled back.
- MARKET and SELL orders skip the hold entirely.
- `HSETNX` on first login initialises portfolio fields without overwriting existing data.

### Portfolio Service
- Processes TRADE events for known users (debit/credit cash, update position/avg_cost/pnl).
- Processes FILLED/CANCELED events to release cash holds via `order_hold:{order_id}` lookup.
- Publishes PORTFOLIO events (full snapshots including `held`) back to Pub/Sub.

### Frontend State
- **Zustand selective subscriptions**: each component selector must be as narrow as possible.
  `useMarketStore(s => s.depth)` not `useMarketStore(s => s)`.
- **Hot-path buffers**: `pendingFilledIds` and `userOrderIds` are module-level Sets, NOT in
  Zustand state. Putting them in state caused ~80 set() calls/sec from synthetic fills.
- **Race condition**: FILLED WebSocket event often arrives before HTTP 201 from gateway.
  `placeOrder` checks `pendingFilledIds.has(order_id)` after the HTTP response and sets the
  initial order status to `'filled'` directly if the fill already arrived.
- **`allTradesRef`**: in CandlestickChart, this ref accumulates ALL raw trades (history + live)
  and is used for interval-switch re-aggregation. Never use `historyTrades` alone for this.
- **Effect ordering**: Effects 1 and 3 in CandlestickChart both depend on `historyTrades`.
  React runs effects in definition order — Effect 1 MUST be defined before Effect 3.
- **Session persistence**: `authStore.init()` runs on App mount and attempts `refresh()` via
  the httpOnly cookie. Success restores `accessToken/userId/username` without re-login.
  The `ready` flag prevents the login page from flashing before the refresh attempt completes.

### WebSocket Broadcaster
- Uses `pubsub.get_message(timeout=1.0)` polling (NOT `async for pubsub.listen()`) to avoid
  a known `RuntimeError: aclose(): asynchronous generator is already running` in redis.asyncio.
- `broadcast()` uses `asyncio.gather()` so a slow client never delays others.
- History-first connect: sends HISTORY frame BEFORE adding client to `active_connections` to
  eliminate the race where a live TRADE could arrive during history send.

---

## Common Failure Modes

| Symptom | Likely Cause |
|---|---|
| No trades in chart | Engine not running or Python annotation error in engine |
| Orders stuck at "active" | Engine not restarted after code change; `_publish_filled` broken |
| FILLED log missing | `[WebSocket] FILLED` not appearing = engine not publishing |
| Race condition not resolved | `userOrderIds.add(id)` must happen BEFORE `pendingFilledIds.has(id)` check |
| Interval switch clears chart | Using `historyTrades` instead of `allTradesRef` for re-aggregation |
| Synthetic fills cause re-renders | `pendingFilledIds`/`userOrderIds` put into Zustand state by mistake |
| Logout on page refresh | `authStore.init()` not called, or refresh cookie path misconfigured |
| Portfolio resets on re-login | `HSETNX` not used (would overwrite), or `/auth/me` not called after refresh |
| Hold not released | Portfolio service not watching FILLED/CANCELED, or `order_hold:` key expired/missing |
| "Insufficient cash" error on valid order | Held amount not released after cancel — check `order_hold:*` keys |
| Orders disappear on refresh | `fetchOrders()` not called after session restore, or `order:{id}` TTL expired |
| Grafana 502 / restart loop | Datasource provisioning UID conflict with old volume — change UID in yaml + dashboard JSON or `docker volume rm …grafana_data` |
| Prod UI calls `localhost:8080` | Vite merged `frontend/.env.local` into Docker build — use `.dockerignore` + `rm .env.local` in `Dockerfile.caddy`; empty `VITE_*` in `.env.prod` + `envEndpoints.ts` |

---

## Resetting Redis (fresh data)

All durable state (portfolios, persisted orders, queues, trade history) lives in Redis. Wipe it with
`redis-cli FLUSHDB` (local) or `docker compose exec redis redis-cli FLUSHDB` (Docker). Full details:
**[backend/README.md §2.4](backend/README.md#24-resetting-redis-fresh-portfolios-orders-queues)**.

---

## Env Config Quick Reference

Backend (profile files `backend/.env.local` for dev, `backend/.env.prod` for deployment):
`REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`, `REDIS_PUBSUB_CHANNEL`, `DEFAULT_SYMBOL`,
`GATEWAY_PORT` (8080), `BROADCASTER_PORT` (8000), `WS_HISTORY_LIMIT` (1000),
`TRADE_HISTORY_CAP` (2000), `ORDER_BOOK_DEPTH` (10),
`MARKET_INITIAL_PRICE` (150), `MARKET_MU` (0.00005, used as mean-reversion strength in generator),
`MARKET_SIGMA` (0.0015), `MARKET_TICK_S` (0.1), `PUSHGATEWAY_URL`, `METRICS_PUSH_INTERVAL_SEC`,
`BLPOP_TIMEOUT_SEC`, `JWT_SECRET`, `STARTING_CAPITAL` (100000)

Frontend (profile files `frontend/.env.local` for dev, `frontend/.env.prod` for Caddy image build):
`VITE_WS_URL`, `VITE_API_URL`, `VITE_SYMBOL`, `VITE_TEST_MODE`, `VITE_LOG_DEBUG`. For **production**
behind Caddy, leave **`VITE_API_URL`** and **`VITE_WS_URL` empty** so `envEndpoints.ts` uses same-origin
`/auth` + `/api` and `ws(s)://<page-host>/ws/market`. Do not set `VITE_API_URL=/` (breaks URLs as `//auth/...`).

---

## Detailed Docs

- Backend internals → [`backend/README.md`](backend/README.md)
- Frontend internals → [`frontend/README.md`](frontend/README.md)
