import { useEffect } from 'react';
import { useMarketStore } from './store/marketStore';
import { useAuthStore } from './store/authStore';
import { CandlestickChart } from './components/CandlestickChart';
import { OrderBook } from './components/OrderBook';
import { OrderPanel } from './components/OrderPanel';
import { PortfolioWidget } from './components/PortfolioWidget';
import { LoginPage } from './components/LoginPage';
import { theme } from './theme';
import type { ConnectionStatus } from './types/market';

// Force portfolioStore to load its cross-store subscriptions at module init
import './store/portfolioStore';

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
  const status   = useMarketStore((s) => s.status);
  const error    = useMarketStore((s) => s.error);
  const testMode = useMarketStore((s) => s.testMode);
  const username = useAuthStore((s) => s.username);
  const logout   = useAuthStore((s) => s.logout);

  return (
    <header
      className="flex items-center justify-between px-3 sm:px-4 h-10 shrink-0 border-b gap-2 overflow-hidden"
      style={{ backgroundColor: theme.bg.secondary, borderColor: theme.border }}
    >
      {/* Brand */}
      <div className="flex items-center gap-2 shrink-0">
        <span
          className="font-bold text-xs sm:text-sm tracking-widest uppercase"
          style={{ color: theme.accent }}
        >
          Synthetic-Bull
        </span>
        <span
          className="text-[10px] px-1 py-0.5 rounded hidden sm:inline"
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

      {/* Connection status + user */}
      <div className="flex items-center gap-2 min-w-0">
        {error && status !== 'connected' && (
          <span className="text-[10px] truncate max-w-32 hidden sm:inline" style={{ color: theme.status.connecting }}>
            {error}
          </span>
        )}
        <StatusDot status={status} />
        <span className="text-[10px] sm:text-xs font-mono whitespace-nowrap" style={{ color: STATUS_COLOR[status] }}>
          {STATUS_LABEL[status]}
        </span>
        {username && (
          <>
            <span className="text-xs font-mono hidden sm:inline" style={{ color: theme.text.muted }}>|</span>
            <span className="text-[10px] sm:text-xs font-mono truncate max-w-20" style={{ color: theme.text.secondary }}>
              {username}
            </span>
            <button
              onClick={logout}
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
        className="flex flex-col lg:flex-row gap-2 p-2 overflow-auto lg:overflow-hidden"
        style={{ height: 'calc(100vh - 40px)' }}
      >
        {/* ── Left: chart ── */}
        <div
          className="rounded-lg overflow-hidden border min-h-[300px] lg:min-h-0"
          style={{ borderColor: theme.border, flex: '3 1 0', minWidth: 0 }}
        >
          <CandlestickChart />
        </div>

        {/* ── Right panel ── */}
        <div
          className="flex flex-col gap-2 shrink-0 w-full lg:w-[340px]"
        >
          {/* Portfolio */}
          <div
            className="rounded-lg overflow-hidden border shrink-0"
            style={{ borderColor: theme.border }}
          >
            <PortfolioWidget />
          </div>

          {/* Order Book */}
          <div
            className="rounded-lg overflow-hidden border min-h-[200px] lg:min-h-0"
            style={{ borderColor: theme.border, flex: '1 1 0' }}
          >
            <OrderBook />
          </div>

          {/* Order Panel */}
          <div
            className="rounded-lg overflow-hidden border min-h-[300px] lg:min-h-0"
            style={{ borderColor: theme.border, flex: '1.4 1 0' }}
          >
            <OrderPanel />
          </div>
        </div>
      </main>
    </div>
  );
}

export default function App() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const ready       = useAuthStore((s) => s.ready);
  const init        = useAuthStore((s) => s.init);
  const connect     = useMarketStore((s) => s.connect);

  // On first mount, try to restore the session from the refresh cookie
  useEffect(() => { init(); }, [init]);

  // Connect to WebSocket only when authenticated (or in test mode)
  useEffect(() => {
    if (!accessToken && !useMarketStore.getState().testMode) return;
    const disconnect = connect();
    return disconnect;
  }, [connect, accessToken]);

  const isTestMode = useMarketStore.getState().testMode;

  if (!ready && !isTestMode) {
    return (
      <div
        className="flex items-center justify-center w-full h-screen"
        style={{ backgroundColor: theme.bg.primary }}
      >
        <span className="text-sm font-mono animate-pulse" style={{ color: theme.text.muted }}>
          Restoring session…
        </span>
      </div>
    );
  }

  if (!accessToken && !isTestMode) {
    return <LoginPage />;
  }

  return <TradingTerminal />;
}
