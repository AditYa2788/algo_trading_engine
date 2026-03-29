
# Project Synthetic-Bull

A fully self-contained, real-time simulated cryptocurrency exchange with a live web trading
terminal. No external data sources — the market is generated entirely in-process.

Built for the **NextBull × IIT Kharagpur Open Soft 2026** competition.

---

## What It Is

```
┌─────────────────────────────────────────────────────────────┐
│  Synthetic Market Generator  (mean-reverting price, ~80 orders/s)│
│  API Gateway                 (FastAPI, order ingestion)      │
│         │                         │                         │
│         └─────────┐ incoming_orders (Redis List) ┐──────────┘
│                   ▼                              │          │
│         Matching Engine  (Price-Time Priority LOB)          │
│                   │  market_updates  (Redis Pub/Sub)        │
│                   ▼                                         │
│         Portfolio Service  (Redis portfolios, PORTFOLIO)    │
│                   │                                         │
│         WebSocket Broadcaster  (:8000)                      │
│                   │                                         │
│         React Trading Terminal (:5173)                      │
└─────────────────────────────────────────────────────────────┘
```

- **Matching Engine** — in-memory Limit Order Book, strict Price-Time priority, LIMIT / MARKET /
  CANCEL order types, self-trade prevention, lazy O(1) cancellation
- **Synthetic Market Generator** — Mean-reverting price path around a baseline, maker/taker mix (~70/30), ~80 order pairs/sec
- **API Gateway** — FastAPI + Pydantic V2 validation, human/bot order ingestion
- **JWT auth on the API Gateway** — access/refresh tokens, protected order routes
- **Portfolio Service** — subscribes to trades, updates per-user portfolio in Redis, publishes PORTFOLIO snapshots
- **WebSocket Broadcaster** — history-first connect, parallel `asyncio.gather()` fan-out
- **React Terminal** — login, portfolio widget, live candlestick chart (1s/5s), order book depth, order placement,
  real-time order status (active → filled / canceled)

---

## Quick Start

### Docker (recommended — one command)

```bash
docker compose up --build
```

Open the trading UI at **`http://localhost/`** (port **80**). Caddy serves the built React app and
reverse-proxies **`/api/*`**, **`/auth/*`**, **`/ws/*`**, and **`/grafana/*`** to the backend
containers (no browser access to internal `8080` / `8000` / `3000` unless you add host port mappings).

Optional explicit profiles (same as [`Deployment.md`](Deployment.md)):

```bash
BACKEND_ENV_FILE=./backend/.env.prod FRONTEND_ENV=prod docker compose up -d --build
```

The Caddy image build uses **`frontend/.env.prod`** (via `FRONTEND_ENV`) and ignores
**`frontend/.env.local`** in context (see repo **`.dockerignore`**) so Vite does not bake dev URLs
into the production bundle.

Observability:
- **Prometheus** scrapes `redis_exporter`, `api_gateway`, `broadcaster`, and `pushgateway` (see `prometheus.yml`).
- **Pushgateway** receives metrics from Matching Engine, Market Generator, and Portfolio Service (`PUSHGATEWAY_URL` in `backend/.env.prod`).
- **Loki + Promtail** collect logs from every container via the Docker socket. All Python services emit structured JSON logs (`service`, `level`, `message` fields) so Loki can index them as stream labels.
- **Grafana** is provisioned from **`grafana/provisioning/`** and **`grafana/dashboards/`**. Two dashboards auto-load:
  - **Synthetic Bull — Overview** (metrics, UID `nextbull-prometheus`)
  - **Synthetic Bull — Logs** (Loki, UID `nextbull-loki`) — filter by service, level, or container
  Use **`http://localhost/grafana/`** (or your public domain + `/grafana/` with TLS).

For production domain + SSL (Caddy), see [`Deployment.md`](Deployment.md).

### Manual (separate terminals)

Use local profiles:
- Backend: `backend/.env.local` (auto-loaded by backend `env_loader.py`)
- Frontend: `frontend/.env.local` (Vite dev)

```bash
# 1 — Redis
redis-server

# 2 — Matching Engine  (start before generator)
python3 backend/matching_engine.py

# 3 — Market Generator
python3 backend/market_generator.py

# 4 — WebSocket Broadcaster
python3 backend/websocket_server.py

# 5 — Portfolio Service
python3 backend/portfolio_service.py

# 6 — API Gateway
python3 backend/api_gateway.py

# 7 — Frontend
cd frontend && bun dev
```

Open `http://localhost:5173`.

Optional local observability:
- Prometheus: http://localhost:9090
- Grafana: http://localhost:3000

If you use `./start.sh`, it will start Pushgateway + Prometheus + Grafana for you (via Docker) and
connect them to the correct in-network hostnames for this repo’s `prometheus.yml`.

> **Rule**: always start the engine before the generator so `BLPOP` is already waiting when
> the first synthetic order hits the queue.

### Resetting Redis (clean slate)

Portfolios, persisted orders, queues, and trade history all live in Redis. To wipe state and
start fresh: **`redis-cli FLUSHDB`** (local) or **`docker compose exec redis redis-cli FLUSHDB`**
(Docker). See **[backend/README.md §2.4](backend/README.md#24-resetting-redis-fresh-portfolios-orders-queues)** for details and `docker compose down -v`.

### Python dependencies

```bash
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
```

---

## Repository Layout

```
backend/
  matching_engine.py     # Core LOB worker
  market_generator.py    # GBM synthetic liquidity provider
  portfolio_service.py   # Trade-driven portfolios, PORTFOLIO snapshots
  api_gateway.py         # FastAPI order ingestion (:8080)
  websocket_server.py    # Real-time WS broadcaster (:8000)
  .env.example           # All backend config variables
  README.md              # ← Critical backend technical docs
  Dockerfile
  requirements.txt

frontend/
  src/
    store/               # Zustand state (marketStore, orderStore, authStore, portfolioStore)
    components/          # CandlestickChart, OrderBook, OrderPanel, LoginPage, PortfolioWidget
    hooks/               # useCandleAggregator
    types/               # WebSocket event interfaces
    utils/               # Namespaced console loggers
  .env.local             # VITE_* config for local/dev
  .env.prod              # VITE_* config for deployment build
  .env.example           # template
  README.md              # ← Critical frontend technical docs
  package.json
  Dockerfile

docker-compose.yml       # One-command full-stack launch (Caddy :80 + Redis + backends + observability)
Caddyfile                # Edge routes: /api, /auth, /ws, /grafana, SPA
.dockerignore            # Excludes frontend .env*.local from Caddy image build context
grafana/                 # Provisioning + dashboard JSON (auto-load on Grafana start)
  provisioning/
    datasources/         # prometheus.yaml + loki.yaml (auto-provisioned)
    dashboards/          # default.yaml (folder provider)
  dashboards/
    synthetic-bull-overview.json   # Metrics dashboard
    logs.json                      # Logs dashboard (Loki)
loki/
  loki-config.yaml       # TSDB storage, 31-day retention, single-process mode
promtail/
  promtail-config.yaml   # Docker socket discovery; JSON pipeline → service/level labels
AGENTS.md                # AI agent context for this codebase
Deployment.md            # Domain, TLS, env profiles, rolling updates, Grafana notes
```

---

## Detailed Technical Documentation

| Document | Covers |
|---|---|
| [`backend/README.md`](backend/README.md) | Redis key design, matching engine internals, data flow traces, service startup order, edge cases, metrics, structured logging |
| [`frontend/README.md`](frontend/README.md) | Zustand store architecture, WebSocket pipeline, candle aggregation, order race condition handling, env / production URLs, logger reference |
| [`Deployment.md`](Deployment.md) | Compose env profiles, Caddy TLS, Grafana root URL, rolling live updates, Loki/Promtail notes |

---

## Key Design Decisions

| Decision | Rationale |
|---|---|
| Redis List as work queue | Decouples producers (gateway, generator) from the engine; `BLPOP` gives zero idle CPU |
| Redis Pub/Sub for broadcast | Engine never knows how many WebSocket clients exist; decoupled fan-out |
| Single-threaded matching engine | Eliminates all locking; Redis queue is the serialisation point |
| Zustand with selective subscriptions | 80+/sec `TRADE` events don't re-render components that don't need trade data |
| Module-level order buffers | `pendingFilledIds` and `userOrderIds` Sets handle the WS-beats-HTTP race condition at zero React overhead |
| JWT with in-memory access token | Stateless auth, no session store, httpOnly refresh cookie for security |
| Full portfolio snapshots over WebSocket | No deltas, no race conditions, latest event is always complete truth |
| GBM crossing spread | Synthetic orders priced to cross immediately ensures constant trade flow and realistic price discovery |

---

## Evaluation Targets (OpenSoft 2026)

| Criterion | Points | Status |
|---|---|---|
| Backend & Architecture | 20% | Price-Time priority LOB, STP, FILLED events, parallel WS broadcast, JWT auth, portfolio service |
| Frontend & UX | 50% | Live chart (1s/5s), depth book, order placement, real-time order status |
| Quant & Bot Logic | 5% bonus | GBM market generator (bots: planned) |
| Code Quality & Deployment | 20% | Docker Compose, modular code, documented |
