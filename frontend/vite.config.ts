import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/** When Caddy proxies :80 → Vite, the browser must open HMR on that port (see docker-compose.dev.yml). */
function hmrFromEnv() {
  const port = process.env.HMR_CLIENT_PORT
  if (!port) return undefined
  const clientPort = Number(port)
  if (Number.isNaN(clientPort)) return undefined
  const protocol = process.env.HMR_PROTOCOL as 'ws' | 'wss' | undefined
  const host = process.env.HMR_CLIENT_HOST
  return {
    clientPort,
    ...(protocol ? { protocol } : {}),
    ...(host ? { host } : {}),
  }
}

const behindEdgeProxy = Boolean(process.env.HMR_CLIENT_PORT)

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true, // 0.0.0.0 in Docker so Caddy can reach Vite
    port: 5173,
    strictPort: true,
    hmr: hmrFromEnv(),
    ...(behindEdgeProxy ? { allowedHosts: true as const } : {}),
  },
})
