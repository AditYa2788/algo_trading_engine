
# Frontend — Critical Technical Documentation

Authoritative reference for the React trading terminal: Zustand stores, WebSocket + REST chart pipeline,
responsive layout, order lifecycle (including **`canceling`** and toasts), JWT auth, and portfolio sync.

**How to run** the app (Docker Compose, Caddy, dev overrides) is documented in the repository root
**[`Readme.md`](../Readme.md)** — not duplicated here.

---

## Table of Contents

1. [Tech Stack](#1-tech-stack)
2. [Directory Structure](#2-directory-structure)
3. [State Architecture — Zustand Stores](#3-state-architecture--zustand-stores)
   - 3.1 [Market Store (`marketStore.ts`)](#31-market-store-marketstorets)
   - 3.2 [Order Store (`orderStore.ts`)](#32-order-store-orderstorets)
   - 3.3 [Auth Store (`authStore.ts`)](#33-auth-store-authstorets)
   - 3.4 [Portfolio Store (`portfolioStore.ts`)](#34-portfolio-store-portfoliostorets)
   - 3.5 [Why Zustand (not Context / Redux)](#35-why-zustand-not-context--redux)
4. [WebSocket & REST Data Paths](#4-websocket--rest-data-paths)
5. [Layout & Responsive Shell](#5-layout--responsive-shell)
6. [Component & Hook Reference](#6-component--hook-reference)
7. [Services & Buses](#7-services--buses)
8. [Order Sizing (`orderSizing.ts`)](#8-order-sizing-ordersizingts)
9. [Order Lifecycle & Race Handling](#9-order-lifecycle--race-handling)
10. [Logger Reference](#10-logger-reference)
11. [Environment Variables](#11-environment-variables)

---

## 1. Tech Stack

| Layer | Library | Notes |
|---|---|---|
| Framework | **React 19** + **Vite 8** | `createRoot`, HMR |
| Language | **TypeScript ~5.9** | `tsc -b` before production build |
| Styling | **Tailwind CSS v4** | `@tailwindcss/vite` plugin |
| State | **Zustand v5** + `subscribeWithSelector` | Narrow selectors + cross-store wiring |
| Charting | **Lightweight Charts v5** | Candlesticks + volume histogram; **technicalindicators** for SMA/EMA overlays |
| HTTP | **axios** | Auth + orders (`fetch` used for **`/api/history`** in `historyApi.ts`) |
| Package manager | **bun** (Docker dev image) or **npm** | `package.json` scripts use `vite` / `tsc` |

---

## 2. Directory Structure

```
frontend/src/
├── store/
│   ├── marketStore.ts       # WebSocket lifecycle + market slices
│   ├── orderStore.ts        # Orders, place/cancel, FILLED/CANCELED sync, toasts
│   ├── authStore.ts         # JWT, axios interceptors, init/refresh
│   └── portfolioStore.ts    # Portfolio + PORTFOLIO WS sync
├── components/
│   ├── CandlestickChart.tsx # Chart + intervals + Studies + limit `createPriceLine` + pan-left history
│   ├── chart/
│   │   └── ChartIndicatorsMenu.tsx  # Add/tune/remove overlay indicators
│   ├── OrderBook.tsx        # Depth ladder + flash + cumulative depth SVG
│   ├── OrderDepthChart.tsx  # Cumulative bid/ask depth chart
│   ├── OrderPanel.tsx       # Legacy stack (entry + open orders) — not used by main layout
│   ├── PortfolioWidget.tsx
│   ├── LoginPage.tsx
│   ├── layout/
│   │   ├── TradingTerminalLayout.tsx  # TopBar + desktop/mobile grids
│   │   ├── TopBar.tsx                 # Logo, symbol, spread, status, logout
│   │   └── MobileTradingPanels.tsx    # Swipe tabs: Book | Orders | Portfolio
│   ├── orders/
│   │   ├── OrderEntryForm.tsx
│   │   └── OpenOrdersList.tsx
│   └── system/
│       ├── ToastStack.tsx
│       └── DisconnectOverlay.tsx
├── hooks/
│   ├── useOhlcvHistory.ts   # GET /api/history + WS buffer merge + pan-left prepend
│   ├── useCandleAggregator.ts  # Live bar + closed-bar tail ref for indicator math
│   ├── useChartInit.ts      # Chart + candle + volume series
│   ├── useOrderBookFlash.ts # Price-level flash on DEPTH change
│   └── useMediaQuery.ts     # `(min-width: 1280px)` for desktop vs mobile shell
├── services/
│   ├── orderSizing.ts       # Hold rounding, max qty, % presets
│   ├── tradingGuards.ts     # isTradingLive, showDisconnectOverlay
│   └── toastBus.ts          # emitToast / subscribeToasts (decoupled from React)
├── types/
│   └── market.ts              # WS events, ChartResolution, History API types
├── utils/
│   ├── envEndpoints.ts      # API base, WS URL, display timezone helper
│   ├── historyApi.ts        # fetchHistoryCandles → /api/history
│   ├── chartIndicators.ts   # SMA/EMA overlays; merge REST + rolled closed + live bar
│   ├── chartAggregation.ts  # RESOLUTION_SECONDS, INITIAL_WINDOW, aggregateToCandles, UTC→local display
│   ├── cumulativeDepth.ts   # Polygons for OrderDepthChart
│   ├── apiError.ts          # formatApiError (structured hold / margin bodies)
│   └── logger.ts
├── theme.ts
├── App.tsx                  # init(), WS connect (once), auth gate, ToastStack
└── main.tsx
```

---

## 3. State Architecture — Zustand Stores

### 3.1 Market Store (`marketStore.ts`)

Owns the WebSocket connection and all public market slices.

**State shape** (unchanged fields in spirit):

| Field | Updated by |
|---|---|
| `status` | `connecting` → `connected` / `error` / `disconnected` |
| `lastTrade` | Each `TRADE` (~80/s live) |
| `depth` | Each `DEPTH` message |
| `lastCanceled` / `lastFilled` | WS events (order store subscribes) |
| `lastPortfolio` | `PORTFOLIO` snapshots |
| `historyTrades` | One-time `HISTORY` frame after connect |
| `error` | Errors + reconnect countdown text |
| `testMode` | `VITE_TEST_MODE === 'true'` at startup |

**`connect()`** — called **once** from `App.tsx` in a `useEffect` with **`[]` deps** (not tied to
`accessToken`). The inline comment warns that putting `connect` in deps can tear down the socket
during `CONNECTING` and stack backoff delays.

- **Live mode**: `WebSocket` to `getWebSocketMarketUrl()`, parses `MarketEvent`. Reconnect backoff:
  **`BACKOFF_BASE_MS = 400`**, exponential, cap **`BACKOFF_MAX_MS = 5000`** (not 1s→30s).
- **Test mode**: `setInterval` every **`TEST_TICK_MS = 150`** (~6.7 ticks/s), random-walk `TRADE` only.

**Important:** The socket comes up **before login** as well — public tape and depth still flow on the
login screen. Authenticated features use REST + JWT separately.

`subscribeWithSelector` wraps the store so other modules can subscribe to `lastFilled` / `lastCanceled`
without reacting to every `lastTrade` update.

---

### 3.2 Order Store (`orderStore.ts`)

**State:** `orders[]`, `placing`, `placeError`, actions `placeOrder`, `cancelOrder`, `fetchOrders`,
internal `_syncFilled` / `_syncCanceled`.

**Module-level hot path (NOT in Zustand):**

```typescript
const pendingFilledIds = new Set<string>();
const userOrderIds     = new Set<string>();
```

Synthetic **`FILLED`** events are ignored for UI work: `_syncFilled` always records **`pendingFilledIds`**,
but skips mutating `orders` until **`userOrderIds.has(order_id)`** (user’s orders only).

**Statuses:** `pending` | `active` | **`canceling`** | `filled` | `canceled` | `error`

- **`canceling`**: HTTP `DELETE` accepted path; UI waits for WS **`CANCELED`** (no immediate
  optimistic `canceled`). If **`CANCELED`** does not arrive within **`CANCEL_CONFIRM_TIMEOUT_MS`**
  (15s), status rolls back to **`active`**, a toast fires, and **`fetchOrders()`** refreshes from the server.
- On **logout**, **`pendingFilledIds`**, **`userOrderIds`**, and all cancel timers are cleared; **`orders`**
  and **`placeError`** reset.

**Race: FILLED before HTTP 201** — unchanged: `pendingFilledIds` + `userOrderIds.add` after response;
order may be created as **`filled`** immediately.

**Toasts** (`emitToast` from `toastBus`): successful place (info/success), fill confirmation, cancel
confirmation, cancel HTTP failure / timeout, etc. **`placeOrder`** does not toast the same text as
`placeError` (form shows inline error).

**Cross-store subscriptions** (module bottom): `lastFilled` → `_syncFilled`, `lastCanceled` →
`_syncCanceled`; **`useAuthStore`** — on new token **`fetchOrders()`**, on logout clear state as above.

---

### 3.3 Auth Store (`authStore.ts`)

Access token in **JS memory** only; refresh via **httpOnly** cookie on `/auth/refresh`.

**`init()`** on mount sets **`ready`** after refresh attempt → avoids login flash (`Restoring session…`).

**Axios interceptors:** `Authorization: Bearer` on requests; **401** on non-`/auth/*` → one **`refresh()`**
retry, else **`logout()`**.

---

### 3.4 Portfolio Store (`portfolioStore.ts`)

**`cash`**, **`held`**, **`position`**, **`avgCost`**, **`realizedPnl`**, **`loaded`**.

**`fetchInitial()`** — `GET /auth/me`. **`_sync`** from **`PORTFOLIO`** when `user_id` matches.

**`App.tsx`** imports **`./store/portfolioStore`** for side-effect subscriptions before render.

---

### 3.5 Why Zustand (not Context / Redux)

**Context** would re-render all consumers on high-frequency `lastTrade` updates.

**Zustand:** per-field selectors (`useMarketStore(s => s.depth)`), `subscribeWithSelector` for
cross-store glue without React, no Provider tree.

---

## 4. WebSocket & REST Data Paths

**WebSocket** (`marketStore`): `HISTORY`, `TRADE`, `DEPTH`, `CANCELED`, `FILLED`, `PORTFOLIO`.

**REST** (`utils/historyApi.ts`): **`GET /api/history?resolution=&start=&end=`** — public, no JWT.
Used by **`useOhlcvHistory`** for initial window + pan-left prepend (`ChartResolution` matches backend:
`1s` … `1h`).

**Event types** — `src/types/market.ts` (`MarketEvent`, `HistoryApiResponse`, `OhlcvCandle`, etc.).

---

## 5. Layout & Responsive Shell

**`TradingTerminalLayout`**: full-height column; **`TopBar`**; then **`TerminalGrid`**.

- **`useMediaQuery('(min-width: 1280px)')`**: **desktop (xl+)** vs **mobile**.
- **Desktop**: CSS grid — chart (large), right column order book + **OrderEntryForm**, bottom row
  **PortfolioWidget** + **OpenOrdersList**. **`DisconnectOverlay`** when **`showDisconnectOverlay`**:
  authenticated, not test mode, status **`disconnected`** or **`error`**.
- **Mobile**: chart (fixed viewport height), **`MobileTradingPanels`** (horizontal snap: Book / Orders /
  Portfolio), then **OrderEntryForm** full-width below.

**`App`**: after auth, **`TradingTerminalLayout`** + **`ToastStack`** (fixed bottom-right).

---

## 6. Component & Hook Reference

### CandlestickChart + `useOhlcvHistory` + `useCandleAggregator`

- **Resolution buttons:** `1s` … `1h` (`ChartResolution`).
- **`useOhlcvHistory(resolution)`**:
  - Phase **`buffering`**: accumulates **`lastTrade`** (+ merges **`historyTrades`** when it arrives)
    into **`wsBufferRef`**.
  - Fetches **`INITIAL_WINDOW[resolution]`** seconds of REST candles (aligned with backend retention
    in `chartAggregation.ts`).
  - Merges **current open bucket** from WS trades (REST only has **finalized** bars from `candle_builder`).
  - On REST failure: degrades to **`aggregateToCandles`** on buffer; **`canFetchOlder`** false.
  - **`fetchOlder()`**: pan-left prepend; filters duplicate boundary timestamps for Lightweight Charts.
- **`useChartInit`**: creates chart + candlestick + volume series.
- **`useLayoutEffect`**: **`setData`** on candle/volume arrays; restores logical range after prepend;
  reapplies in-progress candle from refs to avoid right-edge blank.
- **`useEffect`**: **`series.update`** from **`useCandleAggregator`** (live tick).
- **Overlays (SMA / EMA):** **`ChartIndicatorsMenu`** + **`LineSeries`** per active study; values from
  **`chartIndicators.computeOverlayLine`**. REST **`candles`** do not grow on every bucket close (only
  **`series.update`** does), so **`useCandleAggregator`** keeps **`closedBarsForIndicatorsRef`** (bars
  finalized on interval roll) and **`mergeIndicatorCandles`** merges REST + that tail + the in-progress
  bar before painting — otherwise moving averages flatten on the live chart.
- **Limit orders on chart:** **`useOrderStore.orders`** drives **`ISeriesApi.createPriceLine`** on the
  candlestick series (`syncOrderPriceLines`). **LIMIT** rows with **`pending`**, **`active`**, or
  **`canceling`** (and a finite **`price`**) get a horizontal line (buy = bull color, sell = bear;
  canceling = dashed). Lines are synced after **`setData`** and when orders change; **`removePriceLine`**
  is wrapped so a disposed series does not leave stale entries in the ref map.
- **Pan-left**: subscribes to **`subscribeVisibleLogicalRangeChange`** — dedupes identical ranges
  (live updates fire the callback ~80/s); ignores “full series visible” zoom-out to avoid bad prepend;
  debounce + cooldown **`OLDER_FETCH_COOLDOWN_MS`**.

**Time display:** **`utcSecondsToChartLocalDisplay`** so axis labels match local wall clock (see comment
in `chartAggregation.ts`).

### OrderBook + `useOrderBookFlash` + OrderDepthChart

- Subscribes to **`depth`** and **`lastTrade`** (mid / last price for chart).
- **`OrderDepthChart`**: cumulative depth SVG via **`buildCumulativeDepthPolygons`** (`cumulativeDepth.ts`).
- Row **flash** CSS classes on price/qty changes (`useOrderBookFlash`).

### OrderEntryForm

- Subscribes to market **`status`**, **`testMode`**, **`lastTrade`**, order **`placing`** / **`placeError`** /
  **`placeOrder`**.
- **`isTradingLive`**: disables submit unless **`connected`** or test mode.
- Uses **`orderSizing`** helpers for BUY clamp / % buttons; **`formatApiError`** for hold/margin 400s.

### OpenOrdersList

- Lists **`orders`** with time ( **`getDisplayTimeZone()`** from **`envEndpoints`** ), side, price / MKT,
  qty, status badge (**`canceling`** shows label **`QUEUED`**).
- **Cancel** button only when **`active`** or **`pending`** — hidden while **`canceling`** (engine confirm
  pending).

### TopBar

- **`status`**, **`error`**, **`testMode`**, **`lastTrade`**, **`depth`** (spread %), **`VITE_SYMBOL`**,
  **`logout`** when token present.

### PortfolioWidget

- Unrealised / total P&L gated on **`lastTrade?.price`** as mark (see existing logic — avoid fake P&L
  when mark missing).

### LoginPage

- **`authStore`** login fields.

### System

- **`DisconnectOverlay`** — blocks interaction over terminal when socket down (authenticated live mode).
- **`ToastStack`** — subscribes to **`toastBus`**, auto-dismiss ~4.2s.

### Legacy **`OrderPanel`**

- Vertical **OrderEntryForm** + **OpenOrdersList**; main shell uses the two components separately.

---

## 7. Services & Buses

| Module | Role |
|---|---|
| **`tradingGuards.ts`** | **`isTradingLive`**, **`showDisconnectOverlay`** |
| **`toastBus.ts`** | **`emitToast`**, **`subscribeToasts`** — stores emit without importing React |
| **`orderSizing.ts`** | `holdCostRounded`, `maxBuyQty`, `clampBuyLimitQty`, `qtyFromPercent`, etc. |

---

## 8. Order Sizing (`orderSizing.ts`)

Mirrors gateway hold rounding (**1e-4** USD notional) so the UI does not offer quantities the API will
reject. Used from **OrderEntryForm**.

---

## 9. Order Lifecycle & Race Handling

**Place:** HTTP `POST /api/orders` vs fast WS **`FILLED`** — see §3.2 (`pendingFilledIds`).

**Cancel:**

1. Status → **`canceling`**.
2. **`DELETE /api/orders/:id`**.
3. On HTTP error → revert to **`active`**, toast.
4. On success → wait for WS **`CANCELED`**; **`_syncCanceled`** sets **`canceled`** and clears timer.
5. Timeout → revert **`active`**, toast, **`fetchOrders()`**.

---

## 10. Logger Reference

`src/utils/logger.ts` — **`wsLog`**, **`orderLog`**, **`authLog`**, **`candleLog`**, **`chartLog`**, **`testLog`**.

**Debug** logs only if **`?debug`** in URL or **`VITE_LOG_DEBUG=true`**.

---

## 11. Environment Variables

**`frontend/.env.prod`** is tracked in git and copied during the Caddy Docker build (**`FRONTEND_ENV=prod`**).
**`docker-compose.dev.yml`** sets **`VITE_SAME_ORIGIN_DEV=1`** so dev behind Caddy on **:80** uses same-origin
**`/api`** and **`/ws`** (see **`envEndpoints.ts`**). **`HMR_*`** env vars there tune Vite HMR when proxied.
Optional gitignored **`frontend/.env`** for local overrides.

| Variable | Purpose |
|---|---|
| `VITE_SAME_ORIGIN_DEV` | `1` / `true`: dev uses page host for API/WS (Docker + Caddy) |
| `VITE_WS_URL` | Explicit WS URL when set |
| `VITE_API_URL` | REST base when set |
| `VITE_SYMBOL` | Default symbol on orders |
| `VITE_TEST_MODE` | Fake ticker, no real socket |
| `VITE_LOG_DEBUG` | Verbose console |
| `VITE_DISPLAY_TIMEZONE` | IANA TZ for displayed timestamps (optional) |

**Production (Caddy):** leave **`VITE_API_URL`** and **`VITE_WS_URL` empty** for same-origin `/api`, `/auth`, and
`ws(s)://<host>/ws/market`. Do **not** set **`VITE_API_URL=/`**. Root **`.dockerignore`** still excludes stray
**`frontend/.env.local`** if present — **`Dockerfile.caddy`** runs **`rm -f .env.local`** before build.

---

## See also

- **[`Readme.md`](../Readme.md)** — env files, Docker quick start, observability stack, HTTPS
- **[`backend/README.md`](../backend/README.md)** — API, WS protocol, Redis, `GET /api/history`
