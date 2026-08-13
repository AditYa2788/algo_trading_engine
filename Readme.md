
# Project Synthetic-Bull

A fully self-contained, real-time simulated cryptocurrency exchange with a live web trading
terminal. No external data sources — the market is generated entirely in-process.

Built for the **NextBull × IIT Kharagpur Open Soft 2026** competition.

## Screenshots

**Trading terminal (desktop)** — chart, depth, tape, portfolio, orders, and order entry.

![Trading terminal — desktop](pics/trading-terminal-desktop.png)

**Trading terminal (mobile)** — live chart, book depth, and quick Buy / Sell actions.

![Trading terminal — mobile](pics/trading-terminal-mobile.png)

**Grafana — Synthetic Bull Overview** — matching engine and generator metrics (Pushgateway, Prometheus).

![Grafana — Synthetic Bull overview](pics/grafana-overview.png)

**Grafana — Synthetic Bull Logs** — JSON log volume by service and gateway log stream (Loki).

![Grafana — Synthetic Bull logs](pics/grafana-logs.png)

---

## Configuration

Default environment files are **committed on purpose** so you can clone and run without copying examples. Root **[`.env`](.env)**, **[`backend/.env.prod`](backend/.env.prod)**, and **[`frontend/.env.prod`](frontend/.env.prod)** hold Compose and service defaults; read the comments there for anything extra (TLS, secrets, URLs).

**Local:** build and start everything in the background:

```bash
docker compose up -d --build
```

**Local dev** (optional second Compose file if you want live reload while editing code):

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

With the dev file merged, **backend** services reload from bind mounts / `--reload`, and **Caddy on port 80** proxies the SPA to the **`frontend`** service (Bun + Vite with `./frontend` mounted), so **hot reload works at `http://localhost/`** with the same paths as production (`/api`, `/auth`, `/ws`, `/grafana`). That behavior uses **`Caddyfile.dev`**. If you use **`CADDY_HOST`** with HTTPS in dev, set **`HMR_CLIENT_PORT`**, **`HMR_PROTOCOL`** (e.g. `443` / `wss`), and optionally **`HMR_CLIENT_HOST`** in root **`.env`** so Vite HMR matches the browser URL.

**Production:** point DNS at your server, open **80** and **443**, set **`CADDY_HOST`** (and a strong **`JWT_SECRET`**) per the comments in **`.env`** / **`backend/.env.prod`**, then use the same command:

```bash
docker compose up -d --build
```

With the stack up, open **`http://localhost/`** for the trading terminal (HTTPS on your domain when **`CADDY_HOST`** is set). Grafana is on the same host at **`/grafana/`** (e.g. **`http://localhost/grafana/`**).

| | Username | Password |
|---|---|---|
| **Trading terminal** | `demo` | `demo123` |
| | `judge` | `judge123` |
| | `bot` | `bot123` |
| **Grafana** | `admin` | `admin` |

---

## Architecture (brief)

Synthetic orders and user orders enter a **Redis list** (`incoming_orders`). A **single-threaded matching
engine** maintains the limit order book, publishes **trades**, **depth**, **FILLED/CANCELED**, and a
**trade tape** list. **Redis Pub/Sub** (`market_updates`) fans out to the **WebSocket broadcaster**
(clients), **portfolio service** (cash, position, holds, **PORTFOLIO** events), and **candle builder**
(OHLCV into Redis sorted sets). The **API gateway** serves **JWT auth**, **orders**, and **`GET /api/history`**.

```
                         ┌──────────────────────────────────────────┐
                         │  Browser                                  │
                         │  Trading UI (React)  ·  Grafana /grafana/ │
                         └─────────────────────┬────────────────────┘
                                               │  Caddy :80 (+ TLS if CADDY_HOST)
┌──────────────────────────────────────────────▼──────────────────────────────────────────────┐
│  Edge routes:  / (SPA)   ·   /api /auth   ·   /ws/market   ·   /grafana → upstream services │
└───────┬─────────────────────────────┬─────────────────────────────┬─────────────────────────┘
        │ REST + JWT                  │ WebSocket                   │
        ▼                             ▼                             │
 ┌──────────────┐             ┌──────────────────┐                   │
 │ API Gateway  │             │ WS Broadcaster   │                   │
 │ auth, orders │             │ HISTORY, TRADE,  │                   │
 │ GET /history │             │ DEPTH, FILLED,   │                   │
 └──────┬───────┘             │ CANCELED, …      │                   │
        │                     └────────▲─────────┘                   │
        │ ZRANGE on                    │ SUBSCRIBE                  │
        │ history:ohlcv:*              │ market_updates             │
        │ RPUSH incoming_orders        │                            │
        └──────────────┬───────────────┴────────────────────────────┘
                       │
                       ▼
        ┌──────────────────────────────────────────────────────────────┐
        │  REDIS  (queue + pub/sub + persistence; TCP + Unix in Compose) │
        │  ┌─ LIST incoming_orders  ◄── RPUSH (API Gateway, Generator) │
        │  └─ BLPOP ──────────────► Matching Engine (one worker thread) │
        │                                                              │
        │  PUB/SUB  market_updates  ◄── PUBLISH (engine, portfolio)    │
        │     ├─► WebSocket Broadcaster ──► browsers                   │
        │     ├─► Portfolio service ──► portfolio:* , PORTFOLIO events   │
        │     └─► Candle builder ──► ZADD history:ohlcv:* (1s … 1h)     │
        │                                                              │
        │  LIST trade_history (tape) · STRING order:* / order_hold:*   │
        └──────────────────────────────▲───────────────────────────────┘
                                       │ TRADE, DEPTH, FILLED, CANCELED, …
                              ┌────────┴────────┐
                              │ Matching Engine │
                              │ LOB · STP · MKT │
                              └─────────────────┘

         ┌──────────────────────────────────────────────────────────────┐
         │  Observability (same Compose stack — table below)             │
         │  Prometheus + Pushgateway + redis_exporter  ·  Loki + Promtail │
         │  dashboards + logs in Grafana  (/grafana, same Caddy host)    │
         └──────────────────────────────────────────────────────────────┘
```

Deeper detail: [`backend/README.md`](backend/README.md), [`frontend/README.md`](frontend/README.md), [`AGENTS.md`](AGENTS.md).

---

## What runs in Docker Compose (deployment stack)

| Piece | Role |
|---|---|
| **Caddy** | Edge reverse proxy: static SPA, **`/api`**, **`/auth`**, **`/ws`**, **`/grafana`**; optional TLS when **`CADDY_HOST`** is set |
| **Redis** | Queue, pub/sub, portfolios, orders, trade tape, OHLCV sorted sets (Unix socket + internal TCP) |
| **Engine, generator, gateway, portfolio, candle_builder, broadcaster** | Six Python processes (see backend README) |
| **Prometheus** | Scrapes **metrics** from **`api_gateway`**, **`broadcaster`**, **`redis_exporter`**, and reads **Pushgateway** |
| **Pushgateway** | Engine, generator, and portfolio push counters/gauges (no HTTP `/metrics` in those workers) |
| **redis_exporter** | Exposes Redis stats for Prometheus |
| **Grafana** | Dashboards provisioned from **`grafana/provisioning/`** + **`grafana/dashboards/`** (metrics + Loki logs) |
| **Loki** | Log storage (JSON logs from all services) |
| **Promtail** | Tails Docker container logs, maps `service` / `level` labels for Loki |

Together: **metrics** (Prometheus + Pushgateway + redis_exporter) and **logs** (Promtail → Loki) feed **Grafana** under **`/grafana/`** (e.g. **Synthetic Bull — Overview**, UID **`synthetic-bull-overview`**; **Synthetic Bull — Logs**, UID **`nextbull-logs`**).

---

## Resetting Redis

```bash
docker compose exec redis redis-cli FLUSHDB
```

Details: [backend/README.md §2.5](backend/README.md#25-resetting-redis-fresh-portfolios-orders-queues).

If you still have a valid JWT, the next **`GET /auth/me`** or **`POST /api/orders`** re-seeds
**`portfolio:{user_id}`** in Redis so the UI and **`HOLD_SCRIPT`** agree on cash (see gateway
**`_ensure_portfolio_seeded`** in `backend/README.md`).

---

## Python dependencies (optional local tools)

```bash
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
```

---

## Repository layout (high level)

```
.env                    # Compose: BACKEND_ENV_FILE, FRONTEND_ENV, CADDY_HOST
backend/.env.prod       # Backend containers (tracked)
frontend/.env.prod      # Caddy frontend build (tracked)
backend/                # Six services, Dockerfile
frontend/               # Vite/React app
docker-compose.yml
docker-compose.dev.yml
Caddyfile
prometheus.yml
grafana/  loki/  promtail/
pics/                   # Screenshots linked from this README
AGENTS.md
```

---

## Detailed documentation

| Document | Covers |
|---|---|
| [`backend/README.md`](backend/README.md) | Redis, matching engine, services, Compose matrix, env vars, logging |
| [`frontend/README.md`](frontend/README.md) | Zustand, WebSocket + REST chart, layout, orders, env URLs |
| [`AGENTS.md`](AGENTS.md) | Agent-oriented map of the whole system |

---

## Key design decisions

| Decision | Rationale |
|---|---|
| Redis list as work queue | Decouples producers from the engine; timed `BLPOP` keeps sweeps and metrics alive |
| Redis Pub/Sub | Engine does not track WebSocket client count |
| Single-threaded matching engine | No locks; queue serializes execution |
| Zustand + narrow selectors | High-frequency `TRADE` events do not blanket re-render the tree |
| JWT access in memory + httpOnly refresh | Stateless API auth with safer long-lived refresh |
| Grafana + Prometheus + Loki | One place for health, throughput, and structured logs |

---