/**
 * Vite bakes VITE_* at build time. Production behind Caddy uses same host :80
 * for SPA, /api/*, /auth/* — use empty VITE_API_URL so requests are path-only.
 * A lone "/" base is normalized away (otherwise `/` + `/auth/login` => "//auth/login"
 * which browsers treat as host "auth").
 */
function sameOriginDev(): boolean {
  const v = import.meta.env.VITE_SAME_ORIGIN_DEV as string | undefined;
  return v === '1' || v === 'true';
}

export function getApiBaseUrl(): string {
  const v = import.meta.env.VITE_API_URL as string | undefined;
  const t = v === undefined || v === null ? '' : String(v).trim();
  if (t === '' || t === '/') {
    if (import.meta.env.PROD || sameOriginDev()) return '';
    // Direct Vite on :5173 → gateway on host :8080 (127.0.0.1 avoids flaky localhost resolution).
    return 'http://127.0.0.1:8080';
  }
  return t.replace(/\/$/, '');
}

/**
 * Empty VITE_WS_URL in production: same host as the page, ws or wss from page scheme.
 * Dev default keeps direct connection to the broadcaster port.
 */
export function getWebSocketMarketUrl(): string {
  const v = import.meta.env.VITE_WS_URL as string | undefined;
  const t = v === undefined || v === null ? '' : String(v).trim();
  if (t !== '') return t;
  if (import.meta.env.PROD || sameOriginDev()) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws/market`;
  }
  return 'ws://127.0.0.1:8000/ws/market';
}

/** IANA zone for time labels (e.g. Asia/Kolkata). Empty env = omit → browser local. */
export function getDisplayTimeZone(): string | undefined {
  const v = import.meta.env.VITE_DISPLAY_TIMEZONE as string | undefined;
  const t = v === undefined || v === null ? '' : String(v).trim();
  return t === '' ? undefined : t;
}
