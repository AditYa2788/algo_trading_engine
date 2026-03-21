import { MarketProvider, useMarket } from './context/MarketContext';
import { CandlestickChart } from './components/CandlestickChart';
import { theme } from './theme';
import type { ConnectionStatus } from './types/market';

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  connecting: 'Connecting…',
  connected: 'Live',
  disconnected: 'Disconnected',
  error: 'Error',
};

const STATUS_COLOR: Record<ConnectionStatus, string> = {
  connecting: theme.status.connecting,
  connected: theme.status.connected,
  disconnected: theme.status.disconnected,
  error: theme.status.disconnected,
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
  const { status, lastTrade, error, testMode } = useMarket();

  return (
    <header
      className="flex items-center justify-between px-4 h-10 shrink-0 border-b"
      style={{ backgroundColor: theme.bg.secondary, borderColor: theme.border }}
    >
      {/* Left — brand + optional test badge */}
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
              color: theme.status.connecting,
              borderColor: theme.status.connecting,
              backgroundColor: 'rgba(210, 153, 34, 0.08)',
            }}
          >
            TEST MODE
          </span>
        )}
      </div>

      {/* Center — last price */}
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

      {/* Right — reconnect message + status dot */}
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

      {/* min-h-0 is required on flex children so h-full propagates correctly */}
      <main className="flex-1 min-h-0 p-3">
        <div
          className="w-full h-full rounded-lg overflow-hidden border"
          style={{ borderColor: theme.border }}
        >
          <CandlestickChart />
        </div>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <MarketProvider>
      <TradingTerminal />
    </MarketProvider>
  );
}
