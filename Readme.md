
***

# Project Synthetic-Bull: Core Backend Infrastructure

## Overview
This repository contains the backend infrastructure for Project Synthetic-Bull, a completely self-contained, real-time simulated exchange. This system features a high-throughput matching engine, a synthetic market generator driven by quantitative models, and an event-driven microservice architecture designed to handle high-frequency trading data with zero external data dependencies.

---

## System Architecture

The backend operates on a **Redis-backed Event-Driven Microservice Architecture**. This design decouples order ingestion from trade execution, ensuring the core matching engine never blocks or crashes under heavy load spikes.

### Data Flow
1. **Ingestion**: The API Gateway and the Synthetic Market Generator push normalized JSON order payloads into a Redis Queue (`incoming_orders`).
2. **Execution**: The Core Matching Engine continuously pops orders from the queue and processes them against its strict In-Memory Limit Order Book (LOB).
3. **Broadcast**: Upon trade execution or order book depth changes, the Engine publishes payloads to a Redis Pub/Sub channel (`market_updates`). Every trade is also persisted to the `trade_history` Redis list (capped at 2000 entries) for historical charting.
4. **Streaming**: The WebSocket Broadcaster sends a `HISTORY` frame of past trades to every new client the moment they connect (before joining the live stream), then fans out all subsequent live events in real time.

---

## Core Components & Microservices

### 1. The Core Matching Engine (`matching_engine.py`)
The heart of the exchange. It operates as an isolated, single-threaded Python worker that strictly processes orders using **Price-Time Priority**.
* **In-Memory Limit Order Book**: Utilizes Python dictionaries for $O(1)$ price level lookups and `collections.deque` for First-In-First-Out (FIFO) time priority at each price level.
* **Supported Order Types**: Strictly handles `LIMIT`, `MARKET`, and `CANCEL` message types.
* **Execution Logic**: Enforces Maker/Taker logic, ensuring trades always execute at the resting Maker's price to guarantee market fairness.
* **Trade History Persistence**: Every executed trade is `LPUSH`-ed into the `trade_history` Redis list with its price, volume, and timestamp. The list is capped at 2000 entries via `LTRIM` to prevent unbounded memory growth.

### 2. Synthetic Market Generator (`market_generator.py`)
Acts as the automated liquidity provider and market baseline.
* **Mathematical Model**: Calculates the baseline asset price using Geometric Brownian Motion (GBM):
  $S_{t}=S_{o}exp((\mu-\sigma^{2}/2)t+\sigma W_{t})$
* **Crossing Order Fix**: Orders are generated with BUY prices **above** the baseline and SELL prices **below** — ensuring they cross the spread and actually execute in the matching engine. (The original inverted spread meant no trades ever matched.)

### 3. API Gateway (`api_gateway.py`)
The ingestion point for all human user orders.
* **Framework**: Built with FastAPI for high-performance async I/O.
* **Validation**: Utilizes strict Pydantic V2 models to mathematically guarantee that no malformed payloads, negative prices, or illogical order types reach the core engine.
* **CORS**: `CORSMiddleware` is configured to allow cross-origin requests from the frontend dev server.
* **Endpoints**:
  * `POST /api/orders` — place a LIMIT or MARKET order
  * `DELETE /api/orders/{order_id}` — queue a cancel request for the matching engine

### 4. WebSocket Broadcaster (`websocket_server.py`)
The real-time streaming layer.
* **Framework**: Built with FastAPI's native asynchronous WebSocket support.
* **History-First Connect**: When a new client connects, the server immediately reads up to 1000 trades from `trade_history` (oldest-first) and sends them in a single `HISTORY` frame **before** adding the client to the live broadcast pool. This eliminates the race condition where live updates could overwrite the history seed.
* **Reliable Pub/Sub**: Uses `pubsub.get_message()` polling instead of `async for pubsub.listen()`, which has a known race condition (`RuntimeError: aclose(): asynchronous generator is already running`) in `redis.asyncio`.
* **Message Types Broadcasted**:
  * `HISTORY` — initial bulk frame of raw trades (sent once per connection)
  * `TRADE` — live trade execution event
  * `DEPTH` — top-10 order book snapshot after each match
  * `CANCELED` — confirmation when the engine processes a cancel

---

## Algorithmic Optimizations

To handle the required throughput of 50-100 order messages per second without severe latency, the system utilizes the following algorithmic patterns:

* **O(1) Lazy Deletion for Cancellations**: Instead of performing an $O(N)$ search through queues to cancel an order, the engine maintains a master Hash Map (`order_map`). Cancel requests instantly flag the order's status as `CANCELED` in memory. The engine then simply discards the dead order when it eventually reaches the front of the matching queue.
* **Blocking List Pops (`BLPOP`)**: The matching engine does not waste CPU cycles via active polling. It uses Redis `BLPOP` to remain entirely dormant until an order physically enters the queue, resulting in maximum CPU efficiency.

---

## Frontend — NextBull Web Terminal

A fully functional React trading terminal built with **Vite + TypeScript + Tailwind CSS**.

### Running the Frontend
```bash
cd frontend
bun install     # or npm install
bun dev         # starts dev server at http://localhost:5173
```

### Environment Variables (`frontend/.env`)
```
VITE_WS_URL=ws://localhost:8000/ws/market   # WebSocket broadcaster
VITE_API_URL=http://localhost:8080           # API Gateway (order placement)
VITE_TEST_MODE=false                         # set true for offline fake-data mode
VITE_LOG_DEBUG=true
```

### Layout
```
┌─────────────────────────────────┬──────────────────────┐
│                                 │  Market Order Book   │
│   Candlestick Chart             │  BUY  │  SELL        │
│   [1s] [5s] interval selector  │       │              │
│   "N trades loaded"             │  spread + last price │
│                                 ├──────────────────────┤
│                                 │  Place Order         │
│                                 │  [BUY] [SELL]        │
│                                 │  LIMIT / MARKET      │
│                                 │  Price, Qty, Submit  │
│                                 ├──────────────────────┤
│                                 │  My Orders           │
│                                 │  live status, Cancel │
└─────────────────────────────────┴──────────────────────┘
```

### Key Features

#### Candlestick Chart (`CandlestickChart.tsx`)
* Powered by **TradingView Lightweight Charts v5**.
* **Historical seeding**: On first connect the `HISTORY` WebSocket frame (up to 1000 raw trades) is aggregated into OHLCV candles and loaded via `series.setData()` so the chart is fully populated immediately.
* **Interval selector**: Toggle between **1-second** and **5-second** candles. Switching re-aggregates the same cached history into new bucket sizes — no extra network request.
* **Live updates**: Each incoming `TRADE` event is aggregated in `useCandleAggregator` and applied via `series.update()`, seamlessly extending the chart in real time.
* **Zero gap guarantee**: A `candleRef` holds the latest live candle so it is re-applied after every `setData()` call, ensuring no discontinuity between history and live data.

#### Market Order Book (`OrderBook.tsx`)
* Side-by-side layout: **BUY (bids)** on the left, **SELL (asks)** on the right.
* Depth bars: bid bars grow from the right edge of their column, ask bars from the left — visually radiating outward from the spread.
* Max **10 depth levels** per side.
* Mid-price and spread percentage displayed between the two sides.
* Sourced live from `DEPTH` WebSocket events.

#### Order Placement & My Orders (`OrderPanel.tsx` + `OrderContext.tsx`)
* **BUY / SELL toggle** with color-coded teal / red styling.
* **LIMIT / MARKET** order type selector.
* For LIMIT orders: a price input with a "fill $current" shortcut that auto-fills the last trade price.
* Order submission via **axios** `POST /api/orders`.
* **My Orders table** — shows all orders placed in the session: time, side, price (or `MKT`), quantity, live status badge, and a Cancel button.
* **Cancel flow**: clicking Cancel sends `DELETE /api/orders/{id}` with an optimistic UI update; if the request fails the status rolls back. When the engine confirms cancellation via the `CANCELED` WebSocket event, the status is definitively set.
* **Live status sync**: `OrderContext` subscribes to `lastCanceled` from `MarketContext` and updates the matching local order automatically — even if the cancel was triggered externally.
* Session-scoped `user_id` is generated once on startup and stored in `sessionStorage`. Auth integration is a planned Phase 3 item.

#### WebSocket Connection (`MarketContext.tsx`)
* Exponential back-off reconnection: 1s → 2s → 4s … capped at 30s.
* Exposes: `status`, `lastTrade`, `depth`, `historyTrades`, `lastCanceled`, `error`, `testMode`.
* **Test mode** (`VITE_TEST_MODE=true`): bypasses the WebSocket entirely and generates fake TRADE events client-side at ~7 ticks/second. Useful for frontend-only development.

---

## How to Run Everything

Start each service in a separate terminal from the project root (with the `venv` activated):

```bash
# Terminal 1 — Redis (must be running already as a system service, or:)
redis-server

# Terminal 2 — Matching Engine
python3 backend/matching_engine.py

# Terminal 3 — Market Generator (synthetic liquidity)
python3 backend/market_generator.py

# Terminal 4 — WebSocket Broadcaster
python3 backend/websocket_server.py

# Terminal 5 — API Gateway (order placement)
python3 backend/api_gateway.py

# Terminal 6 — Frontend Dev Server
cd frontend && bun dev
```

Open `http://localhost:5173` in your browser.

> **Note**: The matching engine must be restarted before the market generator when starting fresh, so the `incoming_orders` queue is being consumed before orders are pushed into it.

---

## Roadmap: What Remains

### Phase 3: Authentication & Portfolio
* **User Authentication**: JWT-based login. The session `user_id` in `sessionStorage` is already the hook; it just needs to be replaced with a real token claim.
* **Portfolio Logic**: Track simulated starting capital ($100,000), calculate live P&L per position, and display an account summary panel.
* **Fill Notifications**: The engine currently has no "FILLED" event — add a `FILLED` Pub/Sub message so the frontend can mark orders as filled and update portfolio balances.

### Phase 4: Quantitative Bots
* **Market Maker Bot**: Monitors WebSocket depth, places Limit Bids slightly below and Asks slightly above the mid-price, profits from the spread.
* **Alpha Bot**: Ingests the live trade stream, calculates Moving Average crossovers, fires Market Orders on trend signals.

### Phase 5: Infrastructure & Deployment
* **Dockerization**: `docker-compose.yml` to orchestrate Redis + all four Python services + the frontend build in a single `docker compose up`.
* **Environment Variables**: Abstract all hardcoded ports and Redis hostnames into `.env` files for each service.

### Phase 6: Engine Refinements
* **Garbage Collection**: Background routine to purge lazy-deleted orders that accumulate deep in the order book.
* **Self-Trade Prevention**: Reject orders where the taker and maker share the same `user_id`.
* **Persistent History**: Migrate `trade_history` from a capped Redis list to a time-series database (TimescaleDB or InfluxDB) for unlimited historical charting.

***
