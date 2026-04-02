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
  const username  = useAuthStore((s) => s.username);
  const logout    = useAuthStore((s) => s.logout);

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
          <span
            className="hidden text-[10px] px-1 py-0.5 font-ui md:inline md:rounded"
            style={{ backgroundColor: theme.bg.tertiary, color: theme.text.muted }}
          >
            v0
          </span>
          {testMode && (
            <span
              className="text-[10px] font-mono px-1.5 py-0.5 rounded border animate-pulse"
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
          <span className="text-[10px] sm:text-xs font-mono font-semibold tabular-nums truncate" style={{ color: theme.text.secondary }}>
            {symbol}/USD
          </span>
          <span className="text-[10px] font-mono tabular-nums hidden md:inline" style={{ color: theme.text.muted }}>
            24h — / —
          </span>
          <span className="text-[10px] sm:text-xs font-mono tabular-nums truncate max-w-[9rem] sm:max-w-none" style={{ color: theme.text.primary }}>
            Last {lastTrade ? `$${lastTrade.price.toFixed(2)}` : '—'}
          </span>
          {spreadPct !== null && (
            <span className="text-[10px] font-mono tabular-nums hidden sm:inline" style={{ color: theme.text.muted }}>
              spr {spreadPct}%
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {error && status !== 'connected' && (
            <span className="text-[10px] truncate max-w-28 hidden lg:inline font-ui" style={{ color: theme.status.connecting }}>
              {error}
            </span>
          )}
          <StatusDot status={status} />
          <span className="text-[10px] sm:text-xs font-mono whitespace-nowrap tabular-nums" style={{ color: STATUS_COLOR[status] }}>
            {STATUS_LABEL[status]}
          </span>
          {username && (
            <>
              <span className="text-xs font-mono hidden sm:inline" style={{ color: theme.text.muted }}>|</span>
              <span className="text-[10px] sm:text-xs font-mono truncate max-w-20" style={{ color: theme.text.secondary }}>
                {username}
              </span>
              <button
                type="button"
                onClick={() => void logout()}
                className="text-[10px] font-mono px-1 py-0.5 rounded transition-colors shrink-0"
                style={{
                  color:           theme.status.disconnected,
                  backgroundColor: theme.status.disconnected + '15',
                  border:          `1px solid ${theme.status.disconnected}40`,
                  cursor:          'pointer',
                }}
              >
                Logout
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
