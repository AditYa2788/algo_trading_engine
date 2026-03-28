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

Compose defaults to prod backend env and prod frontend build profile:

- `BACKEND_ENV_FILE=./backend/.env.prod` (default)
- `FRONTEND_ENV=prod` (default, selects `frontend/.env.prod` during image build)

For production deployment, run:

```bash
BACKEND_ENV_FILE=./backend/.env.prod FRONTEND_ENV=prod docker compose up -d --build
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

## 2. Update `Caddyfile` for TLS

Right now the repo’s `Caddyfile` listens on `:80` (HTTP-only). To enable TLS, update it to use your domain(s).

Recommended pattern:

1. Add global ACME email (LetsEncrypt registration)
2. Replace `:80 { ... }` with `example.com { ... }`
3. Optionally add a `www` redirect to the apex domain

Example structure (keep your existing `handle /api`, `handle /auth`, `handle /ws`, the **`@grafana path_regexp ^/grafana($|/)`** block for Grafana, and SPA catch-all inside the `example.com { ... }` block):

```caddyfile
{
  email you@example.com
}

example.com {
  # (paste your existing routes here)
}

www.example.com {
  redir https://example.com{uri} permanent
}
```

Rebuild the Caddy image only after updating `Caddyfile`:

```bash
docker compose up --build
```

---

## 3. Update `docker-compose.yml` for HTTPS + certificate persistence

In `docker-compose.yml`, ensure the `caddy` service publishes both ports and stores certificates persistently.

1. Add `ports: - "443:443"` in addition to the existing `80:80`
2. Add volumes for `/data` and `/config` (Caddy stores ACME certs/state there)

Skeleton change:

```yaml
services:
  caddy:
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - caddy_data:/data
      - caddy_config:/config

volumes:
  caddy_data:
  caddy_config:
```

Then run:

```bash
docker compose up -d --build
```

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
- **`GF_SERVER_ROOT_URL`** must match what users type in the browser, including scheme and optional
  trailing slash, e.g. `https://example.com/grafana/` — update **`docker-compose.yml`** for production.
- **`GF_SERVER_SERVE_FROM_SUB_PATH=true`** is already set.
- **`GF_SERVER_HTTP_ADDR=0.0.0.0`** avoids IPv6-only listen issues behind Docker (Caddy 502).
- Dashboards and the Prometheus datasource are **file-provisioned** from **`grafana/provisioning/`**
  and **`grafana/dashboards/`**. The datasource UID is **`nextbull-prometheus`** (do not duplicate
  that UID in the Grafana DB or provisioning will fail — wipe the `grafana_data` volume or delete the
  conflicting datasource if you see a crash loop).

---

## 6. Verify after deployment

1. Open your domain in a browser: `https://example.com`
2. Confirm:
   - API works: `/api/orders` responds correctly (in browser devtools)
   - WebSocket connects: look for a `wss://example.com/ws/market` connection
   - Trading terminal loads the chart and depth
3. Grafana: open `/grafana/`, confirm folder **Synthetic Bull** and datasource **Prometheus (Synthetic Bull)**.
4. If Caddy fails to issue certs, check:
   - ports `80` and `443` are reachable
   - DNS points to the server
   - Caddy has a correct `email` configured

