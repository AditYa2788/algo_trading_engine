import { memo } from 'react';
import { useAuthStore } from '../../store/authStore';
import { useMarketStore } from '../../store/marketStore';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { CandlestickChart } from '../CandlestickChart';
import { OrderBook } from '../OrderBook';
import { PortfolioWidget } from '../PortfolioWidget';
import { OrderEntryForm } from '../orders/OrderEntryForm.tsx';
import { OpenOrdersList } from '../orders/OpenOrdersList.tsx';
import { DisconnectOverlay } from '../system/DisconnectOverlay';
import { TopBar } from './TopBar';
import { MobileTradingPanels } from './MobileTradingPanels';
import { theme } from '../../theme';
import { showDisconnectOverlay } from '../../services/tradingGuards';

function DesktopTerminalGrid() {
  const status   = useMarketStore((s) => s.status);
  const testMode = useMarketStore((s) => s.testMode);
  const token    = useAuthStore((s) => s.accessToken);
  const overlay  = showDisconnectOverlay(status, testMode, Boolean(token));

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {overlay && <DisconnectOverlay />}
      <div
        className="
          grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-2 overflow-y-auto overflow-x-hidden p-2
          xl:grid-cols-[minmax(0,1fr)_minmax(280px,320px)]
          xl:grid-rows-[minmax(0,1fr)_minmax(128px,220px)]
          xl:overflow-hidden
        "
      >
        <div
          className="flex min-h-[200px] flex-col overflow-hidden rounded-lg border xl:min-h-0 xl:col-start-1 xl:row-start-1"
          style={{ borderColor: theme.border }}
        >
          <CandlestickChart />
        </div>

        <div
          className="flex min-h-[240px] flex-col gap-2 xl:min-h-0 xl:col-start-2 xl:row-start-1 xl:row-span-2"
        >
          <div
            className="min-h-0 flex-1 overflow-hidden rounded-lg border"
            style={{ borderColor: theme.border, flex: '1.35 1 0' }}
          >
            <OrderBook />
          </div>
          <div
            className="max-h-[42vh] min-h-[200px] shrink-0 overflow-hidden rounded-lg border xl:max-h-[min(50vh,420px)]"
            style={{ borderColor: theme.border, flex: '1 1 0' }}
          >
            <OrderEntryForm />
          </div>
        </div>

        <div className="grid min-h-0 grid-cols-1 gap-2 min-[420px]:grid-cols-2 xl:col-start-1 xl:row-start-2">
          <div className="min-h-0 overflow-hidden rounded-lg border" style={{ borderColor: theme.border }}>
            <PortfolioWidget />
          </div>
          <div className="min-h-0 overflow-hidden rounded-lg border" style={{ borderColor: theme.border }}>
            <OpenOrdersList />
          </div>
        </div>
      </div>
    </div>
  );
}

function MobileTerminalGrid() {
  const status   = useMarketStore((s) => s.status);
  const testMode = useMarketStore((s) => s.testMode);
  const token    = useAuthStore((s) => s.accessToken);
  const overlay  = showDisconnectOverlay(status, testMode, Boolean(token));

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {overlay && <DisconnectOverlay />}
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-2">
        <div
          className="flex min-h-[200px] shrink-0 flex-col overflow-hidden rounded-lg border"
          style={{
            borderColor: theme.border,
            height:      'min(46dvh, calc(100dvh - 14rem))',
            maxHeight:   '50dvh',
          }}
        >
          <CandlestickChart />
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <MobileTradingPanels />
        </div>

        <div
          className="flex max-h-[min(72dvh,520px)] shrink-0 flex-col overflow-hidden rounded-lg border"
          style={{ borderColor: theme.border }}
        >
          <OrderEntryForm />
        </div>
      </div>
    </div>
  );
}

function TerminalGrid() {
  const isXl = useMediaQuery('(min-width: 1280px)');
  return isXl ? <DesktopTerminalGrid /> : <MobileTerminalGrid />;
}

const MemoTerminalGrid = memo(TerminalGrid);

export function TradingTerminalLayout() {
  return (
    <div
      className="flex h-screen min-w-0 flex-col overflow-hidden font-ui"
      style={{ backgroundColor: theme.bg.primary }}
    >
      <TopBar />
      <MemoTerminalGrid />
    </div>
  );
}
