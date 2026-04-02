# AGENTS.md — Codebase Context for AI Agents

This file gives AI coding agents the critical context needed to work on Project Synthetic-Bull
without reading every file from scratch.

---

## What This Project Is

A fully self-contained real-time simulated stock/crypto exchange. No external data. The market
is generated internally via a stochastic price process (mean reversion + volatility). Six Python microservices communicate
through Redis. A React frontend renders the live terminal.

---

## Architecture in One Paragraph

The **Synthetic Market Generator** pushes ~80 JSON order objects/second into a Redis List
(`incoming_orders`). The **API Gateway** (FastAPI, port 8080 inside Docker; browsers hit `/api` and
`/auth` on **Caddy :80** in compose) authenticates users via JWT, validates orders, runs **`HOLD_SCRIPT`**
(Lua) to reserve **BUY** notional or **SELL** short-margin before queueing, and pushes orders to the same list. The **Matching Engine** (single-threaded Python
worker) `BLPOP`s from that list and matches orders against an in-memory Limit Order Book using
Price-Time priority. **MARKET** orders use a slippage cap (~5% through the book); remainder can rest;
if the book is empty on arrival, the order is removed from `order_map` and **CANCELED** is published.
On every match or cancel, the engine `PUBLISH`es to Redis Pub/Sub (`market_updates`). The **Portfolio
Service** subscribes and maintains per-user cash, position, and P&L in Redis — it also releases holds
on FILLED/CANCELED events. The **Candle Builder** subscribes to the same channel, rolls **TRADE** events
into per-resolution OHLCV bars in Redis sorted sets (`history:ohlcv:*`); the **API Gateway** serves
**`GET /api/history`** (no JWT) via `ZRANGEBYSCORE` on those keys. The **WebSocket Broadcaster** (FastAPI, port 8000 internally; clients
use **`/ws/market`** on the same host as the SPA) fans out events. The **React Terminal** (Vite
Docker dev compose: Caddy `:80` proxies to Vite; bare-metal dev often `:5173`; production static via Caddy) uses Zustand stores. **Grafana** is served under
**`/grafana/`** with provisioning in `grafana/` (Prometheus datasource UID **`nextbull-prometheus`**).

---

## File Map — Where Things Live

```
backend/matching_engine.py   — OrderBook class: place_order, match_buy, match_sell,
                                cancel_order, execute_trade, _publish_filled, broadcast_depth;
                                MARKET slippage cap + remainder resting; empty-book MARKET → CANCELED
backend/market_generator.py  — SyntheticMarketGenerator: mean-reverting price step,
                                generate_orders (~70% maker / 30% taker), Pushgateway metrics, run loop
backend/candle_builder.py    — Subscribes to market_updates; ZADD/prune history:ohlcv:{resolution}
backend/api_gateway.py       — FastAPI: JWT auth (login/refresh/me), order placement with
                                HOLD_SCRIPT (BUY cash + SELL short-margin), cancel, GET /api/orders,
                                GET /api/history (OHLCV from Redis); persists orders to order:{id} + user_orders:{uid}
backend/portfolio_service.py — Subscribes to TRADE/FILLED/CANCELED events. Updates cash,
                                position, avg_cost, realized_pnl, held in Redis. Publishes
                                PORTFOLIO events back to market_updates.
backend/websocket_server.py  — ConnectionManager, redis_listener, /ws/market endpoint
backend/.env.prod            — Backend env for Docker / default profile (tracked)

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
  CandlestickChart.tsx       — Lightweight Charts; useOhlcvHistory (GET /api/history) + pan-left;
                                useCandleAggregator for live tick; resolutions 1s–1h
  OrderBook.tsx              — Depth ladder + useOrderBookFlash + OrderDepthChart (cumulativeDepth)
  TradingTerminalLayout.tsx  — TopBar + xl desktop grid vs mobile (MobileTradingPanels tabs)
  orders/OrderEntryForm.tsx, OpenOrdersList.tsx — Place/cancel; canceling + toastBus
  PortfolioWidget.tsx        — Cash, Available, Reserved, Position, P&L display
  LoginPage.tsx              — Username/password form, calls authStore.login
  system/ToastStack.tsx, DisconnectOverlay.tsx

frontend/src/hooks/
  useOhlcvHistory.ts         — REST candles + WS buffer merge + fetchOlder prepend
  useCandleAggregator.ts     — In-progress candle + volume bar from lastTrade
  useChartInit.ts            — Chart + candlestick + volume series
  useMediaQuery.ts           — Breakpoint for desktop vs mobile shell

frontend/src/utils/
  chartAggregation.ts        — RESOLUTION_SECONDS, INITIAL_WINDOW, aggregateToCandles, utcSecondsToChartLocalDisplay
  historyApi.ts              — fetchHistoryCandles → /api/history
  cumulativeDepth.ts         — Depth chart polygons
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
| `market_updates` | Pub/Sub channel | engine, portfolio_service | broadcaster, portfolio_service, candle_builder |
| `history:ohlcv:{resolution}` | Sorted set (ZSET) | candle_builder (ZADD + prune) | api_gateway (`GET /api/history`) |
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

Before an order is `RPUSH`ed to `incoming_orders`, the gateway runs **`HOLD_SCRIPT`** (atomic Lua):
- **BUY**: reserve full notional `price * qty` (LIMIT uses limit price; **MARKET** uses a synthetic cap/ref price for the check).
- **SELL**: reserve **short-margin** only on quantity that would open or increase a short:
  `short_qty = max(0, qty - max(0, position))`; hold = `price * short_qty`. Pure reduce-only sells
  against a long need no hold (`hold_amount` may be 0).

If `hold_amount > 0`: increment portfolio **`held`**, set `order_hold:{order_id}` (JSON + 24h TTL).
If the Redis queue push fails, **`held`** is decremented and the key deleted.

When the order completes:
- **FILLED / CANCELED**: Portfolio service releases via `order_hold:{order_id}` (same as BUY-only flow).
- **TRADE events**: Cash/position updates per fill (independent of the reservation).

Frontend shows **Cash**, **Available** (`cash - held`), **Reserved** (`held` when > 0).

---

## WebSocket Event Types

All events share `{ "event": "<TYPE>", ...fields }`:

| Type | Fields | Direction |
|---|---|---|
| `HISTORY` | `trades: [{price, volume, ts}]` | server → client (once on connect) |
| `TRADE` | `price, volume, buyer_id?, seller_id?` | server → client (~80/sec) |
| `DEPTH` | `bids: [[price,qty]], asks: [[price,qty]]` | server → client (throttled snapshots after book changes) |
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
- **HOLD_SCRIPT**: runs for every placement; BUY notional vs SELL short-margin as above. Persist
  `order_hold:{order_id}` only when `hold_amount > 0`. Roll back on queue push failure.
- `HSETNX` on first login initialises portfolio fields without overwriting existing data.
- **`GET /api/history`**: public OHLCV from `history:ohlcv:{resolution}` (see `candle_builder.py`).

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
- **Chart data**: `useOhlcvHistory` fetches `GET /api/history` per resolution, merges WS trades for the
  open bucket, and prepends older bars on pan-left. `useCandleAggregator` updates the right edge from
  `lastTrade`. Do not drop REST + buffer merge or duplicate bar times on prepend.
- **WebSocket `connect()`**: `App.tsx` calls it once on mount (`[]` deps) — not gated on `accessToken`;
  avoid adding `connect` to effect deps (reconnect storms during CONNECTING).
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
| Chart empty after interval change | `useOhlcvHistory` abort/fetch race or REST failure — check network tab for `/api/history` |
| Synthetic fills cause re-renders | `pendingFilledIds`/`userOrderIds` put into Zustand state by mistake |
| Logout on page refresh | `authStore.init()` not called, or refresh cookie path misconfigured |
| Portfolio resets on re-login | `HSETNX` not used (would overwrite), or `/auth/me` not called after refresh |
| Hold not released | Portfolio service not watching FILLED/CANCELED, or `order_hold:` key expired/missing |
| "Insufficient cash" error on valid order | Held amount not released after cancel — check `order_hold:*` keys |
| Orders disappear on refresh | `fetchOrders()` not called after session restore, or `order:{id}` TTL expired |
| Grafana 502 / restart loop | Datasource provisioning UID conflict with old volume — change UID in yaml + dashboard JSON or `docker volume rm …grafana_data` |
| Prod UI calls `localhost:8080` | Wrong `VITE_*` baked at build — keep **`frontend/.env.prod`** empty for API/WS URLs; `.dockerignore` + `Dockerfile.caddy` strip stray `.env.local` |

---

## Resetting Redis (fresh data)

All durable state (portfolios, persisted orders, queues, trade history) lives in Redis. Wipe it with
`redis-cli FLUSHDB` (local) or `docker compose exec redis redis-cli FLUSHDB` (Docker). Full details:
**[backend/README.md §2.5](backend/README.md#25-resetting-redis-fresh-portfolios-orders-queues)**.

---

## Env Config Quick Reference

Backend — tracked **`backend/.env.prod`** (override path via root **`.env`** → **`BACKEND_ENV_FILE`**):
`REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`, `REDIS_PUBSUB_CHANNEL`, `DEFAULT_SYMBOL`,
`GATEWAY_PORT` (8080), `BROADCASTER_PORT` (8000), `WS_HISTORY_LIMIT` (1000),
`TRADE_HISTORY_CAP` (2000), `ORDER_BOOK_DEPTH` (10),
`MARKET_INITIAL_PRICE` (150), `MARKET_MU` (0.00005, used as mean-reversion strength in generator),
`MARKET_SIGMA` (0.0015), `MARKET_TICK_S` (0.1), `PUSHGATEWAY_URL`, `METRICS_PUSH_INTERVAL_SEC`,
`BLPOP_TIMEOUT_SEC`, `JWT_SECRET`, `STARTING_CAPITAL` (100000)

Frontend — tracked **`frontend/.env.prod`** (Caddy build); dev Compose may set **`VITE_*`** inline:
`VITE_WS_URL`, `VITE_API_URL`, `VITE_SYMBOL`, `VITE_TEST_MODE`, `VITE_LOG_DEBUG`. For **production**
behind Caddy, leave **`VITE_API_URL`** and **`VITE_WS_URL` empty** so `envEndpoints.ts` uses same-origin
`/auth` + `/api` and `ws(s)://<page-host>/ws/market`. Do not set `VITE_API_URL=/` (breaks URLs as `//auth/...`).

Root **`.env`**: **`BACKEND_ENV_FILE`**, **`FRONTEND_ENV`**, optional **`CADDY_HOST`** (see **`Readme.md`**).

---

## Detailed Docs

- Backend internals → [`backend/README.md`](backend/README.md)
- Frontend internals → [`frontend/README.md`](frontend/README.md)
