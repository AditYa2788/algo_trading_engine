# Deployment — Domain + SSL (Caddy)

This project’s edge layer is **Caddy** (via `docker-compose.yml` + `Dockerfile.caddy` + `Caddyfile`).
For a public deployment you need:

1. A domain name pointing to your server
2. Ports `80` and `443` reachable from the public internet
3. Caddy configured with that domain so it can obtain an HTTPS certificate
4. The frontend build to use a WebSocket URL compatible with your domain (`wss://...`)

---

## 0. Environment profile selection

This repo now supports explicit local/prod env profiles:

- Backend: `backend/.env.local` and `backend/.env.prod`
- Frontend: `frontend/.env.local` and `frontend/.env.prod`

Compose-level variables live in the **root `.env` file** (auto-loaded by Docker Compose):

```
BACKEND_ENV_FILE=./backend/.env.prod
FRONTEND_ENV=prod
CADDY_HOST=yourdomain.com
```

Copy the template and fill in your values:

```bash
cp .env.example .env
# edit .env — set CADDY_HOST to your domain
```

Then deploy:

```bash
docker compose up -d --build
```

---

## 1. Prerequisites

1. Choose a domain, e.g. `example.com`
2. Create a DNS `A` record for `example.com` -> your server public IP
3. Ensure your firewall/security group allows:
   - `80/tcp` (HTTP)
   - `443/tcp` (HTTPS)

If you also want `www.example.com`, create a DNS `A` record for it too.

---

## 2. Enable TLS — set `CADDY_HOST`

The `Caddyfile` uses `{$CADDY_HOST::80}` as its site address. When `CADDY_HOST` is unset, Caddy
binds `:80` (HTTP-only, local dev). When set to a domain, Caddy automatically obtains and renews a
Let’s Encrypt certificate — no file edits required.

Set it in the root `.env` file (see §0) — Compose loads it automatically for all services.

**Optional — `www` redirect and ACME email:** if you want to redirect `www` or register a specific
email with Let’s Encrypt, add a global block and a `www` block directly in `Caddyfile`:

```caddyfile
{
  email you@example.com
}

{$CADDY_HOST::80} {
  # existing routes unchanged
}

www.yourdomain.com {
  redir https://yourdomain.com{uri} permanent
}
```

---

## 3. Certificate persistence — already handled

`docker-compose.yml` already publishes ports `80`, `443`, and `443/udp`, and mounts named volumes
`caddy_data` and `caddy_config` into the Caddy container. Caddy stores ACME certificates in
`caddy_data` so they survive container restarts and `docker compose down` without being re-requested
(Let's Encrypt rate-limits re-issuance).

No manual changes needed.

---

## 4. Frontend API and WebSocket (production)

The production bundle uses **`frontend/.env.prod`**. For Docker + Caddy, keep:

- **`VITE_API_URL=`** (empty)
- **`VITE_WS_URL=`** (empty)

The app then uses **`src/utils/envEndpoints.ts`**: REST calls go to same-origin paths **`/auth/*`** and
**`/api/*`**, and the WebSocket URL is **`ws://` or `wss://` + `window.location.host` + `/ws/market`**.
That works for `localhost`, a LAN IP, or a public domain with TLS without rebuilding for each host.

**Do not** set `VITE_API_URL=/` — concatenation would produce `//auth/...` (wrong host `auth` in the
browser). **Do not** rely on `frontend/.env.local` inside the Caddy image: the repo **`.dockerignore`**
excludes `frontend/.env*.local`, and **`Dockerfile.caddy`** removes any stray `.env.local` before
`vite build` so dev overrides cannot override prod.

If you ever need a fixed non–same-origin API or WS URL, set explicit `VITE_API_URL` / `VITE_WS_URL`
in `frontend/.env.prod` and rebuild the Caddy image.

---

## 5. Grafana (subpath + provisioning)

- UI path: **`https://your.domain/grafana/`** (or `http://localhost/grafana/` in dev compose).
- **`GF_SERVER_ROOT_URL`** is hardcoded to `http://localhost/grafana/` in `docker-compose.yml`. No
  update needed for production — Caddy is the TLS terminator so Grafana always receives plain HTTP
  internally; only the subpath `/grafana/` matters for asset URL generation.
- **`GF_SERVER_SERVE_FROM_SUB_PATH=true`** is already set.
- **`GF_SERVER_HTTP_ADDR=0.0.0.0`** avoids IPv6-only listen issues behind Docker (Caddy 502).
- Two datasources and two dashboards are **file-provisioned** from **`grafana/provisioning/`** and
  **`grafana/dashboards/`** on every Grafana startup:

| Datasource UID | Type | Used by |
|---|---|---|
| `nextbull-prometheus` | Prometheus | Synthetic Bull — Overview dashboard |
| `nextbull-loki` | Loki | Synthetic Bull — Logs dashboard |

Do not duplicate these UIDs in the Grafana DB — if you see a crash loop on startup, wipe the
`grafana_data` volume (`docker compose down -v grafana`) and let provisioning re-create them.

**Loki note:** The `loki` container runs as `root` (`user: root` in compose) because Docker named
volumes are owned by `root:root` at creation and Loki's default uid `10001` cannot create its
`/loki/chunks`, `/loki/rules`, and `/loki/compactor` subdirectories otherwise. This is consistent
with Grafana's own quickstart examples. The `promtail` container mounts `/var/run/docker.sock`
read-only to discover and tail container logs; the log pipeline extracts `service` and `level`
labels from the JSON lines emitted by the Python services.

---

## 6. Rolling updates (live server — containers already running)

When services are already running in production and you push new code, use this procedure to
minimise downtime. All state is in Redis and named Docker volumes, so the engine, portfolio
service, and gateway can be restarted without losing the order book's in-flight queue.

### Step 1 — Pull and build new images on the server

```bash
git pull
docker compose build
```

`build` only rebuilds images; it does not touch running containers.

### Step 2 — Roll backend services (sub-second reconnect)

Replace backend containers one group at a time. Caddy keeps retrying upstream connections during
the restart window (~1–3 s per service) so active WebSocket clients get a brief reconnect, not a
hard 502.

```bash
# Stateless workers — safe to restart immediately
docker compose up -d --no-deps engine generator portfolio

# HTTP + WS services — restart after workers are up
docker compose up -d --no-deps gateway broadcaster
```

### Step 3 — Roll the edge proxy + frontend (2–5 s frontend downtime)

```bash
docker compose up -d --no-deps caddy
```

Caddy rebuilds the React bundle during its image build. Connected browser tabs will reload once
the new Caddy container is up. TLS certificates in the `caddy_data` volume are unaffected.

### Step 4 — Roll observability stack (no user-facing impact)

```bash
docker compose up -d --no-deps prometheus pushgateway redis_exporter loki promtail grafana
```

Loki persists its chunks in `loki_data`; Promtail persists read positions in `promtail_positions`.
Both survive container replacement without re-ingesting old logs.

### Full replacement (acceptable brief downtime)

If don't need the above granularity, a single command replaces everything and Compose handles
dependency ordering:

```bash
BACKEND_ENV_FILE=./backend/.env.prod FRONTEND_ENV=prod docker compose up -d --build --remove-orphans
```

---

## 7. Verify after deployment

1. Open your domain in a browser: `https://example.com`
2. Confirm:
   - API works: `/api/orders` responds correctly (in browser devtools)
   - WebSocket connects: look for a `wss://example.com/ws/market` connection
   - Trading terminal loads the chart and depth
3. Grafana: open `/grafana/`, confirm folder **Synthetic Bull** contains both dashboards:
   - **Synthetic Bull — Overview** (metrics)
   - **Synthetic Bull — Logs** (Loki) — should show log lines within ~30 s of startup
4. If Caddy fails to issue certs, check:
   - ports `80` and `443` are reachable
   - DNS points to the server
   - Caddy has a correct `email` configured

