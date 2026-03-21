import { useEffect } from 'react';
import { useMarketStore } from './store/marketStore';
import { CandlestickChart } from './components/CandlestickChart';
import { OrderBook } from './components/OrderBook';
import { OrderPanel } from './components/OrderPanel';
import { theme } from './theme';
import type { ConnectionStatus } from './types/market';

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

function TopBar() {
  // Selective subscriptions — each re-renders only when its own slice changes
  const status    = useMarketStore((s) => s.status);
  const lastTrade = useMarketStore((s) => s.lastTrade);
  const error     = useMarketStore((s) => s.error);
  const testMode  = useMarketStore((s) => s.testMode);

  return (
    <header
      className="flex items-center justify-between px-4 h-10 shrink-0 border-b"
      style={{ backgroundColor: theme.bg.secondary, borderColor: theme.border }}
    >
      {/* Brand */}
      <div className="flex items-center gap-3">
        <span
          className="font-bold text-sm tracking-widest uppercase"
          style={{ color: theme.accent }}
        >
          Synthetic-Bull
        </span>
        <span
          className="text-xs px-1.5 py-0.5 rounded"
          style={{ backgroundColor: theme.bg.tertiary, color: theme.text.muted }}
        >
          v0
        </span>
        {testMode && (
          <span
            className="text-xs font-mono px-2 py-0.5 rounded border animate-pulse"
            style={{
              color:           theme.status.connecting,
              borderColor:     theme.status.connecting,
              backgroundColor: 'rgba(210,153,34,0.08)',
            }}
          >
            TEST MODE
          </span>
        )}
      </div>

      {/* Last trade price */}
      <div className="flex items-center gap-2">
        {lastTrade && (
          <span
            className="font-mono text-sm font-semibold tabular-nums"
            style={{ color: theme.text.primary }}
          >
            ${lastTrade.price.toFixed(2)}
          </span>
        )}
        {lastTrade && (
          <span className="font-mono text-xs" style={{ color: theme.text.muted }}>
            qty&nbsp;{lastTrade.volume}
          </span>
        )}
      </div>

      {/* Connection status */}
      <div className="flex items-center gap-2">
        {error && status !== 'connected' && (
          <span className="text-xs truncate max-w-48" style={{ color: theme.status.connecting }}>
            {error}
          </span>
        )}
        <StatusDot status={status} />
        <span className="text-xs font-mono" style={{ color: STATUS_COLOR[status] }}>
          {STATUS_LABEL[status]}
        </span>
      </div>
    </header>
  );
}

function TradingTerminal() {
  return (
    <div
      className="flex flex-col w-full h-full"
      style={{ backgroundColor: theme.bg.primary }}
    >
      <TopBar />

      <main
        className="flex gap-2 p-2"
        style={{ height: 'calc(100vh - 40px)' }}
      >
        {/* ── Left: chart ── */}
        <div
          className="rounded-lg overflow-hidden border"
          style={{ borderColor: theme.border, flex: '3 1 0', minWidth: 0 }}
        >
          <CandlestickChart />
        </div>

        {/* ── Right panel ── */}
        <div
          className="flex flex-col gap-2 shrink-0"
          style={{ width: '340px' }}
        >
          <div
            className="rounded-lg overflow-hidden border"
            style={{ borderColor: theme.border, flex: '1 1 0', minHeight: 0 }}
          >
            <OrderBook />
          </div>

          <div
            className="rounded-lg overflow-hidden border"
            style={{ borderColor: theme.border, flex: '1.4 1 0', minHeight: 0 }}
          >
            <OrderPanel />
          </div>
        </div>
      </main>
    </div>
  );
}

export default function App() {
  // Initialise the WebSocket (or test-mode ticker) once on mount.
  // No Provider wrappers needed — Zustand stores are module-level singletons.
  const connect = useMarketStore((s) => s.connect);

  useEffect(() => {
    const disconnect = connect();
    return disconnect;
  }, [connect]);

  return <TradingTerminal />;
}
