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

Example structure (keep your existing `handle /api`, `handle /auth`, `handle /ws`, `handle /grafana`, and SPA catch-all inside the `example.com { ... }` block):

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

## 4. Frontend WebSocket URL for production

Your React frontend makes WebSocket connections to the broadcaster (`/ws/market`) using `VITE_WS_URL`.

Important: the current `Dockerfile.caddy` bakes this value at build time as:

- `VITE_WS_URL=ws://localhost/ws/market`

For a domain deployment, you must rebuild with a production-compatible WebSocket URL:

- Use `wss://example.com/ws/market` (note the `wss`)

Practical options:

1. **Preferred**: change the Docker build to accept `VITE_WS_URL` as a build arg, then set it to `wss://<your-domain>/ws/market`.
2. **Alternative**: modify frontend code to compute WS URL from `window.location` (so it automatically uses the correct scheme/host).

Until this is fixed, the UI will attempt to connect WebSocket on `localhost`, which will fail for remote users.

---

## 5. Grafana base URL (optional but recommended)

`docker-compose.yml` currently sets:

- `GF_SERVER_ROOT_URL=http://localhost/grafana`

For HTTPS + a real domain, update it to:

- `GF_SERVER_ROOT_URL=https://example.com/grafana`

This prevents redirect/link issues in Grafana UI.

---

## 6. Verify after deployment

1. Open your domain in a browser: `https://example.com`
2. Confirm:
   - API works: `/api/orders` responds correctly (in browser devtools)
   - WebSocket connects: look for a `wss://example.com/ws/market` connection
   - Trading terminal loads the chart and depth
3. If Caddy fails to issue certs, check:
   - ports `80` and `443` are reachable
   - DNS points to the server
   - Caddy has a correct `email` configured

