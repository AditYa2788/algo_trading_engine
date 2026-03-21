# AGENTS.md — Codebase Context for AI Agents

This file gives AI coding agents the critical context needed to work on Project Synthetic-Bull
without reading every file from scratch.

---

## What This Project Is

A fully self-contained real-time simulated stock/crypto exchange. No external data. The market
is generated internally via Geometric Brownian Motion. Four Python microservices communicate
through Redis. A React frontend renders the live terminal.

---

## Architecture in One Paragraph

The **Synthetic Market Generator** pushes ~80 JSON order objects/second into a Redis List
(`incoming_orders`). The **API Gateway** (FastAPI, port 8080) does the same for human/bot orders.
The **Matching Engine** (single-threaded Python worker) `BLPOP`s from that list and matches
orders against an in-memory Limit Order Book using Price-Time priority. On every match or cancel,
it `PUBLISH`es to a Redis Pub/Sub channel (`market_updates`). The **WebSocket Broadcaster**
(FastAPI, port 8000) subscribes to that channel and fans out events to all connected browser
clients. The **React Terminal** (Vite, port 5173) connects via WebSocket and renders live charts,
depth, and order status using Zustand stores.

---

## File Map — Where Things Live

```
backend/matching_engine.py   — OrderBook class: place_order, match_buy, match_sell,
                                cancel_order, execute_trade, _publish_filled, broadcast_depth
backend/market_generator.py  — SyntheticMarketGenerator: calculate_next_price (GBM),
                                generate_orders (crossing spread), run loop
backend/api_gateway.py       — FastAPI: POST /api/orders, DELETE /api/orders/{id},
                                OrderRequest Pydantic model
backend/websocket_server.py  — ConnectionManager, redis_listener, /ws/market endpoint
backend/.env.example         — All configurable env vars for all four services

frontend/src/store/
  marketStore.ts             — Zustand: WebSocket lifecycle, all market data slices,
                                startLiveMode / startTestMode, subscribeWithSelector
  orderStore.ts              — Zustand: orders[], placeOrder, cancelOrder,
                                _syncFilled, _syncCanceled, pendingFilledIds, userOrderIds

frontend/src/components/
  CandlestickChart.tsx       — TradingView chart, allTradesRef buffer, 4-effect pipeline
  OrderBook.tsx              — Bid/ask depth grid from DEPTH events
  OrderPanel.tsx             — Order form + My Orders table with status badges

frontend/src/hooks/
  useCandleAggregator.ts     — Aggregates lastTrade into in-progress OHLCV candle

frontend/src/types/market.ts — TradeEvent, DepthEvent, CancelEvent, FilledEvent,
                                HistoryEvent, HistoryTradeEntry, MarketEvent union
frontend/src/utils/logger.ts — wsLog, orderLog, candleLog, chartLog, testLog
```

---

## Redis Keys

| Key | Type | Writer | Reader |
|---|---|---|---|
| `incoming_orders` | List | gateway, generator | engine (BLPOP) |
| `market_updates` | Pub/Sub channel | engine | broadcaster |
| `trade_history` | List (capped 2000) | engine (LPUSH+LTRIM) | broadcaster (LRANGE on connect) |

---

## WebSocket Event Types

All events share `{ "event": "<TYPE>", ...fields }`:

| Type | Fields | Direction |
|---|---|---|
| `HISTORY` | `trades: [{price, volume, ts}]` | server → client (once on connect) |
| `TRADE` | `price, volume` | server → client (~80/sec) |
| `DEPTH` | `bids: [[price,qty]], asks: [[price,qty]]` | server → client (after every match) |
| `FILLED` | `order_id` | server → client (when order fully matched) |
| `CANCELED` | `order_id` | server → client (when cancel processed) |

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
- **FILLED events**: published after maker qty hits 0, and after taker loop if fully consumed
  or if MARKET order's remainder is dropped.
- **Python version note**: type annotations in engine methods MUST NOT use `X | Y` union syntax
  (Python 3.10+ only). Use no annotation or `Optional[X]` from `typing`.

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

---

## Env Config Quick Reference

Backend (all in `backend/.env`, loaded via python-dotenv):
`REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`, `REDIS_PUBSUB_CHANNEL`, `DEFAULT_SYMBOL`,
`GATEWAY_PORT` (8080), `BROADCASTER_PORT` (8000), `WS_HISTORY_LIMIT` (1000),
`TRADE_HISTORY_CAP` (2000), `ORDER_BOOK_DEPTH` (10),
`MARKET_INITIAL_PRICE` (150), `MARKET_MU` (0.00005), `MARKET_SIGMA` (0.0015), `MARKET_TICK_S` (0.1)

Frontend (in `frontend/.env`):
`VITE_WS_URL`, `VITE_API_URL`, `VITE_SYMBOL`, `VITE_TEST_MODE`, `VITE_LOG_DEBUG`

---

## Detailed Docs

- Backend internals → [`backend/README.md`](backend/README.md)
- Frontend internals → [`frontend/README.md`](frontend/README.md)
