import { memo } from 'react';
import { useAuthStore } from '../../store/authStore';
import { useMarketStore } from '../../store/marketStore';
import { CandlestickChart } from '../CandlestickChart';
import { OrderBook } from '../OrderBook';
import { PortfolioWidget } from '../PortfolioWidget';
import { OrderEntryForm } from '../orders/OrderEntryForm.tsx';
import { OpenOrdersList } from '../orders/OpenOrdersList.tsx';
import { DisconnectOverlay } from '../system/DisconnectOverlay';
import { TopBar } from './TopBar';
import { theme } from '../../theme';
import { showDisconnectOverlay } from '../../services/tradingGuards';

function TerminalGrid() {
  const status   = useMarketStore((s) => s.status);
  const testMode = useMarketStore((s) => s.testMode);
  const token    = useAuthStore((s) => s.accessToken);
  const overlay  = showDisconnectOverlay(status, testMode, Boolean(token));

  return (
    <div className="relative flex-1 min-h-0 flex flex-col min-w-0">
      {overlay && <DisconnectOverlay />}
      <div
        className="
          grid flex-1 min-h-0 gap-2 p-2
          grid-cols-1
          overflow-y-auto overflow-x-hidden
          min-w-0
          xl:grid-cols-[minmax(0,1fr)_minmax(280px,320px)]
          xl:grid-rows-[minmax(0,1fr)_minmax(128px,220px)]
          xl:overflow-hidden
        "
      >
        <div
          className="min-h-[200px] rounded-lg overflow-hidden border flex flex-col xl:min-h-0 xl:col-start-1 xl:row-start-1"
          style={{ borderColor: theme.border }}
        >
          <CandlestickChart />
        </div>

        <div
          className="flex min-h-[240px] flex-col gap-2 xl:min-h-0 xl:col-start-2 xl:row-start-1 xl:row-span-2"
        >
          <div
            className="min-h-0 flex-1 rounded-lg overflow-hidden border"
            style={{ borderColor: theme.border, flex: '1.35 1 0' }}
          >
            <OrderBook />
          </div>
          <div
            className="shrink-0 rounded-lg overflow-hidden border min-h-[200px] max-h-[42vh] xl:max-h-[min(50vh,420px)]"
            style={{ borderColor: theme.border, flex: '1 1 0' }}
          >
            <OrderEntryForm />
          </div>
        </div>

        <div
          className="min-h-[120px] xl:min-h-0 xl:col-start-1 xl:row-start-2 grid min-h-0 grid-cols-1 min-[420px]:grid-cols-2 gap-2"
        >
          <div className="min-h-0 rounded-lg overflow-hidden border" style={{ borderColor: theme.border }}>
            <PortfolioWidget />
          </div>
          <div className="min-h-0 rounded-lg overflow-hidden border" style={{ borderColor: theme.border }}>
            <OpenOrdersList />
          </div>
        </div>
      </div>
    </div>
  );
}

const MemoTerminalGrid = memo(TerminalGrid);

export function TradingTerminalLayout() {
  return (
    <div
      className="flex flex-col w-full h-screen overflow-hidden font-ui min-w-0"
      style={{ backgroundColor: theme.bg.primary }}
    >
      <TopBar />
      <MemoTerminalGrid />
    </div>
  );
}
