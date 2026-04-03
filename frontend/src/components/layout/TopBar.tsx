import { useMarketStore } from '../../store/marketStore';
import { useAuthStore } from '../../store/authStore';
import { theme } from '../../theme';
import type { ConnectionStatus } from '../../types/market';

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  connecting:   'Connecting…',
  connected:    'Live',
  disconnected: 'Disconnected',
  error:        'Error',
};

const STATUS_COLOR: Record<ConnectionStatus, string> = {
  connecting:   theme.status.connecting,
  connected:    theme.status.connected,
  disconnected: theme.status.disconnected,
  error:        theme.status.disconnected,
};

function LogoutIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

function StatusDot({ status }: { status: ConnectionStatus }) {
  const color = STATUS_COLOR[status];
  const pulse = status === 'connected' || status === 'connecting';

  return (
    <span className="relative flex items-center justify-center w-2.5 h-2.5">
      {pulse && (
        <span
          className="absolute inline-flex w-full h-full rounded-full opacity-75 animate-ping"
          style={{ backgroundColor: color }}
        />
      )}
      <span
        className="relative inline-flex rounded-full w-2 h-2"
        style={{ backgroundColor: color }}
      />
    </span>
  );
}

export function TopBar() {
  const status    = useMarketStore((s) => s.status);
  const error     = useMarketStore((s) => s.error);
  const testMode  = useMarketStore((s) => s.testMode);
  const lastTrade = useMarketStore((s) => s.lastTrade);
  const depth     = useMarketStore((s) => s.depth);
  const accessToken = useAuthStore((s) => s.accessToken);
  const logout      = useAuthStore((s) => s.logout);

  const asks = depth ? [...depth.asks].sort((a, b) => a[0] - b[0]) : [];
  const bids = depth ? [...depth.bids].sort((a, b) => b[0] - a[0]) : [];
  const bestAsk = asks[0]?.[0];
  const bestBid = bids[0]?.[0];
  const spread =
    bestAsk !== undefined && bestBid !== undefined ? bestAsk - bestBid : null;
  const spreadPct =
    spread !== null && bestBid > 0 ? ((spread / bestBid) * 100).toFixed(3) : null;

  const symbol = import.meta.env.VITE_SYMBOL ?? 'SYNTH';

  return (
    <header
      className="shrink-0 border-b overflow-hidden"
      style={{ backgroundColor: theme.bg.secondary, borderColor: theme.border }}
    >
      <div className="flex items-center justify-between px-3 sm:px-4 h-10 gap-2">
        <div className="flex items-center gap-2 shrink-0 min-w-0">
          <img
            src="/logo.svg"
            alt=""
            width={32}
            height={32}
            className="h-7 w-7 shrink-0 md:h-8 md:w-8"
          />
          <span
            className="hidden font-bold text-xs tracking-widest uppercase font-ui md:inline md:text-sm"
            style={{ color: theme.accent }}
          >
            Synthetic-Bull
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <StatusDot status={status} />
            <span
              className="text-[0.625rem] sm:text-xs font-mono whitespace-nowrap tabular-nums"
              style={{ color: STATUS_COLOR[status] }}
            >
              {STATUS_LABEL[status]}
            </span>
          </div>
          {testMode && (
            <span
              className="text-[0.625rem] font-mono px-1.5 py-0.5 rounded border animate-pulse"
              style={{
                color:           theme.status.connecting,
                borderColor:     theme.status.connecting,
                backgroundColor: 'rgba(210,153,34,0.08)',
              }}
            >
              TEST
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 min-w-0 flex-1 px-1">
          <span className="text-[0.625rem] sm:text-xs font-mono font-semibold tabular-nums truncate" style={{ color: theme.text.secondary }}>
            {symbol}/USD
          </span>
          <span className="text-[0.625rem] sm:text-xs font-mono tabular-nums truncate max-w-[9rem] sm:max-w-none" style={{ color: theme.text.primary }}>
            Last {lastTrade ? `$${lastTrade.price.toFixed(2)}` : '—'}
          </span>
          {spreadPct !== null && (
            <span className="text-[0.625rem] font-mono tabular-nums hidden sm:inline" style={{ color: theme.text.muted }}>
              spr {spreadPct}%
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {error && status !== 'connected' && (
            <span className="text-[0.625rem] truncate max-w-28 hidden lg:inline font-ui" style={{ color: theme.status.connecting }}>
              {error}
            </span>
          )}
          {accessToken && (
            <button
              type="button"
              onClick={() => void logout()}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded transition-colors"
              style={{
                color:           theme.status.disconnected,
                backgroundColor: theme.status.disconnected + '15',
                border:          `1px solid ${theme.status.disconnected}40`,
                cursor:          'pointer',
              }}
              aria-label="Log out"
              title="Log out"
            >
              <LogoutIcon />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
