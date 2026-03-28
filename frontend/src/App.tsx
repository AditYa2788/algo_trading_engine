import { useEffect } from 'react';
import { useMarketStore } from './store/marketStore';
import { useAuthStore } from './store/authStore';
import { LoginPage } from './components/LoginPage';
import { theme } from './theme';
import { TradingTerminalLayout } from './components/layout/TradingTerminalLayout';
import { ToastStack } from './components/system/ToastStack';

import './store/portfolioStore';

export default function App() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const ready         = useAuthStore((s) => s.ready);
  const init          = useAuthStore((s) => s.init);

  useEffect(() => {
    init();
  }, [init]);

  // One socket per page load. Do not put `connect` in deps from useStore((s) => s.connect))
  // — inline selectors get a new function reference each render in React 19 + zustand 5,
  // which can re-run this effect, call teardown while the socket is still CONNECTING
  // (close code ≠ 1000), and stack exponential backoff (~1+2+4+8s ≈ 15s).
  useEffect(() => {
    const disconnect = useMarketStore.getState().connect();
    return disconnect;
  }, []);

  const isTestMode = useMarketStore.getState().testMode;

  if (!ready && !isTestMode) {
    return (
      <div
        className="flex items-center justify-center w-full h-screen font-ui"
        style={{ backgroundColor: theme.bg.primary }}
      >
        <span className="text-sm font-mono animate-pulse tabular-nums" style={{ color: theme.text.muted }}>
          Restoring session…
        </span>
      </div>
    );
  }

  if (!accessToken && !isTestMode) {
    return <LoginPage />;
  }

  return (
    <>
      <TradingTerminalLayout />
      <ToastStack />
    </>
  );
}
