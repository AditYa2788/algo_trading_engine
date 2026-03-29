
# Frontend — Critical Technical Documentation

This document is the authoritative reference for the React trading terminal. It covers the Zustand
state architecture, every component's data dependencies, WebSocket event handling, the candle
aggregation pipeline, JWT authentication and portfolio sync, and the high-frequency order lifecycle.

---

## Table of Contents

1. [Tech Stack](#1-tech-stack)
2. [Directory Structure](#2-directory-structure)
3. [State Architecture — Zustand Stores](#3-state-architecture--zustand-stores)
   - 3.1 [Market Store (`marketStore.ts`)](#31-market-store-marketstorets)
   - 3.2 [Order Store (`orderStore.ts`)](#32-order-store-orderstorets)
   - 3.3 [Auth Store (`authStore.ts`)](#33-auth-store-authstorets)
   - 3.4 [Portfolio Store (`portfolioStore.ts`)](#34-portfolio-store-portfoliostorets)
   - 3.5 [Why Not Redux / Context](#35-why-not-redux--context)
4. [WebSocket Event Pipeline](#4-websocket-event-pipeline)
5. [Component Reference](#5-component-reference)
   - 5.1 [CandlestickChart](#51-candlestickchart)
   - 5.2 [OrderBook](#52-orderbook)
   - 5.3 [OrderPanel](#53-orderpanel)
   - 5.4 [App / TopBar](#54-app--topbar)
   - 5.5 [LoginPage](#55-loginpage)
   - 5.6 [PortfolioWidget](#56-portfoliowidget)
6. [Order Sizing & Hold Alignment](#6-order-sizing--hold-alignment-srcservicesordersizingts)
7. [Order Lifecycle & Race Condition Handling](#7-order-lifecycle--race-condition-handling)
8. [Logger Reference](#8-logger-reference)
9. [Environment Variables](#9-environment-variables)
10. [Running the Frontend](#10-running-the-frontend)

---

## 1. Tech Stack

| Layer | Library | Purpose |
|---|---|---|
| Framework | React 18 + Vite | Component tree, HMR dev server |
| Language | TypeScript 5 | Full type safety across all layers |
| Styling | Tailwind CSS | Utility classes for layout |
| State | **Zustand v5** | Global stores with selective subscriptions |
| Charting | TradingView Lightweight Charts v5 | OHLCV candlestick rendering |
| HTTP | axios | Orders, auth (`/auth/login`, `/auth/refresh`, `/auth/me`), interceptors |
| Package manager | bun | Fast install + dev server start |

---

## 2. Directory Structure

```
frontend/src/
├── store/
│   ├── marketStore.ts      # WebSocket connection + market data (Zustand)
│   ├── orderStore.ts       # Order placement, cancel, fill tracking (Zustand)
│   ├── authStore.ts        # JWT login, logout, refresh; axios interceptors
│   └── portfolioStore.ts   # Portfolio snapshot + WS sync (Zustand)
├── components/
│   ├── CandlestickChart.tsx # TradingView chart + interval selector
│   ├── OrderBook.tsx        # Live bid/ask depth grid
│   ├── OrderPanel.tsx       # Order form + My Orders table
│   ├── LoginPage.tsx        # Username/password gate before terminal
│   └── PortfolioWidget.tsx  # Cash, P&L, position (mark-to-market)
├── hooks/
│   └── useCandleAggregator.ts  # Aggregates raw trades into OHLCV buckets
├── types/
│   └── market.ts            # All WebSocket event interfaces
├── utils/
│   ├── envEndpoints.ts      # API base + WS URL for dev vs Caddy production build; getDisplayTimeZone()
│   ├── apiError.ts          # Extracts user-friendly messages from axios errors (incl. structured hold errors)
│   └── logger.ts            # Namespaced coloured console loggers
├── theme.ts                 # Centralised colour/font tokens
├── App.tsx                  # Auth gate, root layout + WebSocket init
└── main.tsx                 # ReactDOM.createRoot entry point
```

---

## 3. State Architecture — Zustand Stores

### 3.1 Market Store (`marketStore.ts`)

Owns the entire WebSocket connection lifecycle and all market data slices.

**State shape:**

| Field | Type | Updated by |
|---|---|---|
| `status` | `ConnectionStatus` | WS open/close/error |
| `lastTrade` | `TradeEvent \| null` | Every `TRADE` WS message (~80/sec) |
| `depth` | `DepthEvent \| null` | Every `DEPTH` WS message |
| `lastCanceled` | `CancelEvent \| null` | Every `CANCELED` WS message |
| `lastFilled` | `FilledEvent \| null` | Every `FILLED` WS message |
| `lastPortfolio` | `PortfolioEvent \| null` | Every `PORTFOLIO` WS message (per-user snapshot) |
| `historyTrades` | `HistoryTradeEntry[] \| null` | One-time `HISTORY` frame on connect |
| `error` | `string \| null` | WS errors / reconnect countdowns |
| `testMode` | `boolean` | Env flag at startup |

**`connect()` action** — called from `App.tsx`'s `useEffect` when `accessToken` is set (or in test
mode without login). Branches on `isTestMode()`:

- **Live mode** (`startLiveMode`): opens a `WebSocket`, wires all `onmessage`/`onerror`/`onclose`
  handlers, implements exponential back-off reconnection (1s → 2s → 4s … capped at 30s).
  Returns a cleanup function that closes the socket and cancels any pending retry timer.

- **Test mode** (`startTestMode`): starts a `setInterval` emitting random-walk `TradeEvent`
  objects at ~7 ticks/second. No real WebSocket involved.

**`subscribeWithSelector` middleware** is applied so the order store can subscribe to individual
fields (`lastFilled`, `lastCanceled`) without firing on every state change.

---

### 3.2 Order Store (`orderStore.ts`)

Owns the user's order list and HTTP communication with the API gateway. The gateway derives the
trading identity from the JWT (`Authorization: Bearer`); `placeOrder` does **not** send a
client-generated `user_id` in the request body.

**Orders are persisted server-side** in Redis (`order:{order_id}` + `user_orders:{user_id}`).
On login or session restore, `fetchOrders()` calls `GET /api/orders` and restores the full
order list (up to 100 most recent, TTL 24h). This means orders survive page refreshes.

**State shape:**

| Field | Type | Description |
|---|---|---|
| `orders` | `MyOrder[]` | All user orders (restored from server + new this session) |
| `placing` | `boolean` | True while the HTTP POST is in-flight |
| `placeError` | `string \| null` | Last order placement error |

**Order status lifecycle:**

```
pending  →  active  →  filled    (fully matched by engine)
                    →  canceled  (user canceled or engine confirmed cancel)
                    →  error     (HTTP placement failed)
```

**Module-level hot-path buffers (outside Zustand state):**

```typescript
const pendingFilledIds = new Set<string>();  // FILLED events received before HTTP 201
const userOrderIds     = new Set<string>();  // all known order_ids (restored + new)
```

These live outside Zustand deliberately. Every FILLED event for a synthetic order (~80+/sec)
hits `_syncFilled`. Without the `userOrderIds` gate, each call would clone the `orders` array
and trigger a re-render for every subscribed component — even when nothing changed. With the gate:

```
synthetic FILLED → userOrderIds.has(id) → false → return (zero Zustand work)
user FILLED      → userOrderIds.has(id) → true  → set() → re-render ✓
```

**Race condition: WebSocket beats HTTP**

The path from "engine processes order" to "FILLED arrives at browser" is:
`engine → Redis PUBLISH → broadcaster → WebSocket`. This is often faster than the HTTP round-trip
`browser → API gateway → HTTP 201 → browser` because the gateway RPUSHes to Redis first, then
responds — so the engine can process and publish FILLED before the HTTP response travels back.

The fix is `pendingFilledIds`: `_syncFilled` always adds to this Set even if the order isn't in
`orders` yet. When the HTTP 201 arrives and `placeOrder` adds the order to the store, it checks
`pendingFilledIds.has(order_id)` and creates the order with `status: 'filled'` directly.

**Cross-store subscriptions** (wired at module import time):

```typescript
useMarketStore.subscribe(
  (state) => state.lastFilled,
  (lastFilled) => useOrderStore.getState()._syncFilled(lastFilled.order_id),
);
useMarketStore.subscribe(
  (state) => state.lastCanceled,
  (lastCanceled) => useOrderStore.getState()._syncCanceled(lastCanceled.order_id),
);
// On login/session restore: fetch persisted orders from server
useAuthStore.subscribe((state) => {
  if (state.accessToken) useOrderStore.getState().fetchOrders();
});
```

These fire synchronously on each WebSocket message — no component or effect wiring needed.

---

### 3.3 Auth Store (`authStore.ts`)

Owns JWT access state and login lifecycle. The access token lives **only in JavaScript memory**
(Zustand state), not `localStorage` — reduces exposure if untrusted script runs in the page (XSS).

**State shape:**

| Field | Type | Description |
|---|---|---|
| `accessToken` | `string \| null` | Short-lived JWT for `Authorization: Bearer` |
| `userId` | `string \| null` | Subject id from token / login response |
| `username` | `string \| null` | Display name after login |
| `loggingIn` | `boolean` | True while `POST /auth/login` is in-flight |
| `loginError` | `string \| null` | Last login failure message |
| `ready` | `boolean` | Flips to `true` after the initial `refresh()` attempt on page load |

**Actions:**

| Action | Behaviour |
|---|---|
| `init()` | Called once on App mount. Tries `refresh()` via httpOnly cookie — restores session silently on page reload. Sets `ready = true` when done (success or failure). |
| `login(username, password)` | `POST /auth/login` (credentials via cookie where applicable); stores token and profile on success |
| `logout()` | Clears token and user fields |
| `refresh()` | `POST /auth/refresh`; updates token (and decoded claims) on success |

**Session restore**: On page load, `App.tsx` calls `init()` which attempts `refresh()`. While
`ready` is `false`, a "Restoring session…" spinner is shown instead of the login page. This
prevents the login form from flashing briefly before the refresh cookie is checked.

**Axios interceptors** (defined at module level in `authStore.ts`, after the store — no React
components involved):

- **Request:** reads `useAuthStore.getState().accessToken` and sets `Authorization: Bearer <token>`
  on every outgoing request when a token exists.
- **Response:** on HTTP **401** for non-`/auth/*` URLs, retries the request once after `refresh()`;
  if refresh fails or a second 401 occurs, calls `logout()`.

---

### 3.4 Portfolio Store (`portfolioStore.ts`)

Owns the user's portfolio snapshot (cash, position, cost basis, realised P&L, reserved cash) and
keeps it in sync with the backend.

**State shape:**

| Field | Type | Description |
|---|---|---|
| `cash` | `number` | Total account cash (after executed trades). **Initialised to `0`** — not the starting capital — so the UI never displays a stale `$100,000` before Redis is read. |
| `held` | `number` | Cash reserved for open BUY LIMIT orders |
| `position` | `number` | Signed position size |
| `avgCost` | `number` | Average entry price |
| `realizedPnl` | `number` | Realised P&L |
| `loaded` | `boolean` | Flips to `true` after a successful `fetchInitial()` OR a `PORTFOLIO` WS update, OR when the initial fetch fails (balances then arrive via WebSocket). Until `true`, the widget shows `—` for all monetary values. |

**Available cash** = `cash - held`. Displayed in `PortfolioWidget` as "Available". When `held > 0`,
a separate "Reserved" row is shown in amber.

**Actions:**

| Action | Behaviour |
|---|---|
| `fetchInitial()` | `GET /auth/me` — seeds state from Redis-backed portfolio (Bearer from interceptor). On failure, sets `loaded = true` anyway; balances will arrive via `PORTFOLIO` WS event. |
| `_sync(ev)` | Overwrites all numeric fields from a live `PortfolioEvent` |

**Cross-store subscriptions** (module import time; `App.tsx` imports `./store/portfolioStore` so they
wire before first render):

- **`useMarketStore.subscribe`** on `lastPortfolio`: if `lastPortfolio.user_id` matches
  `useAuthStore.getState().userId`, calls `_sync(lastPortfolio)`. Ignores events for other users.
- **`useAuthStore.subscribe`** on `accessToken`: whenever the token is truthy (login or token
  rotation), calls `fetchInitial()` so the widget reflects persisted Redis state.
  On logout, all fields reset to `0` / `false`.

---

### 3.5 Why Not Redux / Context

**Context** was replaced because every state change (including `lastTrade` at 80/sec) re-rendered
all consumers — `CandlestickChart`, `OrderBook`, `OrderPanel`, `TopBar` — simultaneously.

**Redux** was skipped because the state is two simple, independent domains. Its action/reducer
boilerplate provides no benefit here.

**Zustand** wins because:
- Selective subscriptions: `useMarketStore(s => s.depth)` only re-renders when `depth` changes
- `subscribeWithSelector` enables cross-store wiring without any React component involvement
- Module-level stores are singletons — no Provider wrapper in the tree

---

## 4. WebSocket Event Pipeline

All market data enters via a single WebSocket connection managed in `marketStore.ts`.

```
Backend WebSocket (ws://localhost:8000/ws/market)
         │
         ▼
ws.onmessage → JSON.parse(ev.data) as MarketEvent
         │
         ├── event == 'HISTORY'   → set({ historyTrades })   [once on connect]
         ├── event == 'TRADE'     → set({ lastTrade })        [~80/sec]
         ├── event == 'DEPTH'     → set({ depth })            [after every match]
         ├── event == 'CANCELED'  → set({ lastCanceled })     [on cancel confirm]
         ├── event == 'FILLED'    → set({ lastFilled })       [on order fill]
         └── event == 'PORTFOLIO' → set({ lastPortfolio })    [per-user portfolio snapshot]
```

**Event types** (`src/types/market.ts`):

| Event | Payload fields | Consumer |
|---|---|---|
| `HISTORY` | `trades: HistoryTradeEntry[]` | `CandlestickChart` (seeds chart on connect) |
| `TRADE` | `price`, `volume` | `CandlestickChart`, `OrderBook`, `TopBar` |
| `DEPTH` | `bids: [price,qty][]`, `asks: [price,qty][]` | `OrderBook` |
| `CANCELED` | `order_id` | `orderStore._syncCanceled` via subscription |
| `FILLED` | `order_id` | `orderStore._syncFilled` via subscription |
| `PORTFOLIO` | `user_id`, `cash`, `position`, `avg_cost`, `realized_pnl`, `held` | `portfolioStore._sync` via subscription (filtered by `userId`) |

`PortfolioEvent` is the typed interface for `PORTFOLIO` messages.

---

## 5. Component Reference

### 5.1 CandlestickChart

**Store subscriptions:** `lastTrade`, `historyTrades`

**Internal state:** `intervalSec: 1 | 5`, `totalTrades: number`

**`allTradesRef: useRef<HistoryTradeEntry[]>([])`** — persistent buffer of every raw trade seen
this session (history seed + all live ticks). This is the source of truth for re-aggregation.

**Four effects (in definition order, which matters for React's execution guarantee):**

| # | Trigger | Action |
|---|---|---|
| Effect 1 | `historyTrades` changes | Seeds `allTradesRef` from the HISTORY frame |
| Effect 2 | `lastTrade` changes | Appends each live tick to `allTradesRef` with `Date.now()/1000` |
| Effect 3 | `historyTrades` or `intervalSec` changes | Calls `aggregateToCandles(allTradesRef.current, intervalSec)` → `series.setData()` |
| Effect 4 | `candle` changes (from `useCandleAggregator`) | Calls `series.update(candle)` for the in-progress live candle |

**Why Effect 1 before Effect 3?** React runs effects in definition order. When `historyTrades`
changes both fire. Effect 1 must populate `allTradesRef` before Effect 3 reads it.

**Why `allTradesRef` instead of just `historyTrades`?** `historyTrades` is a frozen snapshot set
once on connect. Live trades arrive as `lastTrade` (single value, no history). Switching intervals
would previously lose all live trades. `allTradesRef` grows continuously, so interval switches
always re-aggregate the complete session.

**Effect 2 — trade timestamp**: Uses `lastTrade.ts` (server-side UTC epoch seconds published by the
engine) when present, falling back to `Date.now() / 1000`. This prevents chart gaps when the
server clock differs slightly from the browser clock.

**`useCandleAggregator` hook** — takes `lastTrade` and `intervalSec`, maintains a single
in-progress candle. Buckets are computed on the server `ts` (fallback `Date.now()/1000`), then
remapped via `utcSecondsToChartLocalDisplay()` so TradingView Lightweight Charts shows local-clock
time labels rather than UTC:

```
bucketUtc   = Math.floor(tsSec / intervalSec) * intervalSec
bucketTime  = utcSecondsToChartLocalDisplay(bucketUtc)   // re-encodes as local wall-clock
```

`utcSecondsToChartLocalDisplay` (in `src/utils/chartAggregation.ts`) re-encodes a real UTC epoch
so the chart library prints the browser's local clock digits. Required because Lightweight Charts
v5 treats `time` as UTC for its axis labels.

Resets all state when `intervalSec` changes. Returns the current in-progress candle.

---

### 5.2 OrderBook

**Store subscriptions:** `depth`, `lastTrade`

Renders a two-column grid of bid/ask price levels sourced directly from `DEPTH` events. `lastTrade`
is used only for the mid-price display row — it does not affect the depth grid. Depth bars use
percentage-width spans growing outward from the spread.

---

### 5.3 OrderPanel

**Store subscriptions (order store):** `orders`, `placing`, `placeError`, `placeOrder`, `cancelOrder`  
**Store subscriptions (market store):** `lastTrade`

`lastTrade` is used only for the "fill $current" price shortcut button.

**Order status badge colors:**

| Status | Color |
|---|---|
| `pending` | amber (connecting) |
| `active` | green (connected) |
| `filled` | accent (teal) |
| `canceled` | muted grey |
| `error` | red (disconnected) |

**Cancel button** is shown only for `active` or `pending` orders. `filled` and `canceled` are
terminal — no cancel button rendered.

**`cancelOrder` flow:**
1. Optimistic update → status `'canceled'`
2. `DELETE /api/orders/:id` sent
3. If HTTP fails → rollback to `'active'`
4. If HTTP succeeds → engine queues the cancel; WS `CANCELED` event later confirms definitively

---

### 5.4 App / TopBar

**`App.tsx`** has no providers. It side-effect-imports `./store/portfolioStore` so cross-store
subscriptions register at module load. **Authentication gate:** if there is no `accessToken` and
the app is not in test mode, only `<LoginPage />` is rendered — no WebSocket. When `accessToken` is
set (or test mode is on), `useEffect` calls `connect()` from `useMarketStore` and returns the
disconnect cleanup on dependency change. Zustand stores are module singletons.

**Layout:** `TradingTerminal` wraps `TopBar` and a two-column main area: chart (left), right column
with **`PortfolioWidget`** above **`OrderBook`** above **`OrderPanel`**.

**`TopBar`** subscribes to `status`, `lastTrade`, `error`, `testMode` from the market store, and
`username` / `logout` from the auth store. When logged in, shows the username and a **Logout**
button next to the connection status.

---

### 5.5 LoginPage

**Store subscriptions:** `loggingIn`, `loginError`, `login` from `authStore`.

Renders a username/password form. Demo account hints (if present) guide quick testing. Submit
calls `authStore.login(username, password)`; on success the parent `App` re-renders into
`TradingTerminal`.

---

### 5.6 PortfolioWidget

**Store subscriptions:** `loaded`, `cash`, `held`, `position`, `avgCost`, `realizedPnl` from `portfolioStore`;
`lastTrade` from `marketStore` (mark price).

Displays **Cash**, **Available** (`cash - held`), **Reserved** (only if `held > 0`, amber colour),
**Position**, **Avg Cost**, **Realised P&L**, **Unrealised P&L** (mark-to-market), and **Total P&L**.

**`loaded` guard**: All monetary values display `—` until `portfolioStore.loaded` is `true`.
This prevents showing a stale `$0` between page load and the first `GET /auth/me` response.

**Mark price guard**: `markPrice` is `lastTrade?.price` — `undefined` until the first live `TRADE`
event arrives (not defaulted to `0`). Using `0` as mark would calculate a huge fake unrealised loss
on any open position. When `markPrice` is absent:
- **Unrealised P&L** and **Total P&L** show `—` (muted colour) instead of a misleading value.
- The **Mark** price header badge is hidden.

Positive P&L values use the bull (green) colour; negative use the bear (red) colour.

---

## 6. Order Sizing & Hold Alignment (`src/services/orderSizing.ts`)

The gateway rounds hold cost as `round(price * qty, 4)` before comparing against `cash - held`.
The frontend mirrors this exact rounding to avoid UI-shown quantities that the gateway would reject:

| Helper | Purpose |
|---|---|
| `holdCostRounded(price, qty)` | `Math.round(price * qty * 10000) / 10000` — matches gateway hold formula |
| `maxBuyQty(cash, held, price)` | Binary-search + guard loop to find the largest qty where `holdCostRounded ≤ available` |
| `clampBuyLimitQty(cash, held, price, qty)` | Clamps a user-typed BUY LIMIT qty to the gateway-acceptable maximum; called in `OrderEntryForm` before submit |
| `qtyFromPercent(...)` | Scales `maxBuyQty` / `maxSellQty` by a percentage preset (25/50/75/100%) with the same guard |

**`apiError.ts`** — when the gateway returns a structured 400 body
(`{message, cash, held, available, required_hold}`), the error formatter renders it as:
`"Insufficient available cash for this order (available $90000.00, required hold $10000.0000)"`
so the user sees exact figures in the order entry error bar.

## 7. Order Lifecycle & Race Condition Handling

```
User clicks Submit
       │
       ▼
placeOrder() starts
  └── axios.post('/api/orders')  ──── await ────┐
                                                 │
       ┌─── WebSocket path (often faster) ───┐  │
       │                                     │  │
       │  Engine: RPUSH → BLPOP → match      │  │
       │  → PUBLISH FILLED{order_id}         │  │
       │  → WebSocket broadcaster            │  │
       │  → browser onmessage                │  │
       │  → set({ lastFilled })              │  │
       │  → subscription fires               │  │
       │  → _syncFilled(order_id)            │  │
       │    pendingFilledIds.add(order_id)   │  │
       │    userOrderIds.has → false → skip  │  │
       └─────────────────────────────────────┘  │
                                                 │ HTTP 201 arrives
                                   placeOrder resumes
                                   userOrderIds.add(order_id)
                                   pendingFilledIds.has(order_id) → true
                                   → order born as status:'filled'
```

If the HTTP response arrives first (Scenario B — no race condition):
```
placeOrder resumes → userOrderIds.add(id) → pendingFilledIds.has(id) → false
→ order born as status:'active'
→ FILLED WS event arrives later
→ _syncFilled → userOrderIds.has(id) → true → set() → status:'filled'
```

Both scenarios result in the correct final state.

---

## 8. Logger Reference

All loggers are in `src/utils/logger.ts`. Debug logs are hidden unless `VITE_LOG_DEBUG=true` or
`?debug` is in the URL. Info/warn/error always show.

| Export | Namespace | Color | Used for |
|---|---|---|---|
| `wsLog` | `[WebSocket]` | Blue | WS connect, disconnect, all incoming events |
| `orderLog` | `[Order]` | Orange | Order placement, fill, cancel lifecycle |
| `authLog` | `[Auth]` | Gold | Auth/session debugging (import where needed) |
| `candleLog` | `[Candle]` | Amber | Candle open/close/tick (debug only) |
| `chartLog` | `[Chart]` | Teal | Chart init, setData calls, series updates |
| `testLog` | `[TestMode]` | Purple | Test mode tick events |

**Key logs to verify the FILLED pipeline:**

```
[WebSocket]  msg #N FILLED  order=<uuid>           ← engine published, frontend received
[Order]      [WS→sub] FILLED for USER order <uuid> ← subscription matched user order
[Order]      ✔ FILLED confirmed for order <uuid>   ← store updated, badge turns filled
[Order]      [RACE] FILLED arrived before HTTP 201  ← race condition was handled
```

---

## 9. Environment Variables

Defined in profile files:
- local/dev: `frontend/.env.local` (Vite dev only — **not** copied into the Caddy Docker image)
- deployment build: `frontend/.env.prod` (selected by `FRONTEND_ENV` in `Dockerfile.caddy`)
- baseline template: `frontend/.env.example`

Runtime resolution is implemented in **`src/utils/envEndpoints.ts`** and used by **`authStore`**,
**`orderStore`**, **`portfolioStore`**, and **`marketStore`**.

| Variable | Typical local (`.env.local`) | Purpose |
|---|---|---|
| `VITE_WS_URL` | `ws://localhost:8000/ws/market` | Explicit WebSocket URL when set |
| `VITE_API_URL` | `http://localhost:8080` | REST base URL when set |
| `VITE_SYMBOL` | `SYNTH` | Trading symbol sent in order payloads |
| `VITE_TEST_MODE` | `false` | `true` disables WebSocket; uses fake ticker |
| `VITE_LOG_DEBUG` | `false` | `true` enables debug-level logs in console |
| `VITE_DISPLAY_TIMEZONE` | `Asia/Kolkata` (or empty) | IANA timezone for order/trade time labels in the UI (e.g. `America/New_York`). Empty or unset = browser local timezone. API timestamps remain UTC epoch; this only affects display. |

### Production (Docker + Caddy on port 80)

In **`frontend/.env.prod`**, leave **`VITE_API_URL`** and **`VITE_WS_URL` empty**:

- **`getApiBaseUrl()`** — In production builds, empty or `/` becomes **no host**: requests use
  same-origin paths **`/auth/...`** and **`/api/...`** through Caddy. In **dev** (`import.meta.env.DEV`),
  empty falls back to `http://localhost:8080`.
- **`getWebSocketMarketUrl()`** — In production, empty means **`ws://` or `wss://`** (from the page
  scheme) **`//` + `window.location.host` + `/ws/market`**, so LAN IPs, domains, and HTTPS work without
  rebuilding.

**Never** set `VITE_API_URL=/` intending “root” — the stores concatenate `base + '/auth/login'`, which
becomes **`//auth/login`** and the browser treats `auth` as a hostname.

The repo **`.dockerignore`** excludes `frontend/.env*.local` from the image build context, and
**`Dockerfile.caddy`** runs `rm -f .env.local ...` before `vite build` so Vite cannot merge a dev file
over `.env.prod`.

For domain + TLS and Grafana subpath notes, see [`../Deployment.md`](../Deployment.md).

---

## 10. Running the Frontend

**Local development**

```bash
cd frontend
bun install          # install dependencies (first time only)
bun dev              # dev server at http://localhost:5173
```

Use **`frontend/.env.local`** with `VITE_API_URL` / `VITE_WS_URL` pointing at localhost gateway and
broadcaster ports (see `.env.example`).

**Full stack (Docker)**

From the project root, the UI is shipped **inside the Caddy image** (there is no separate
`frontend` service in `docker-compose.yml`):

```bash
docker compose up --build
```

Open **`http://localhost/`** (not `:5173`). See the [root README](../Readme.md) for observability
and [`../Deployment.md`](../Deployment.md) for `BACKEND_ENV_FILE` / `FRONTEND_ENV` overrides.
