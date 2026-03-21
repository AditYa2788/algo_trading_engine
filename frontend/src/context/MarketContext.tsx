import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import type {
  CancelEvent,
  ConnectionStatus,
  DepthEvent,
  HistoryTradeEntry,
  MarketEvent,
  TradeEvent,
} from '../types/market';
import { wsLog, testLog } from '../utils/logger';

const WS_URL = import.meta.env.VITE_WS_URL ?? 'ws://localhost:8000/ws/market';

// Exponential back-off: 1s → 2s → 4s … capped at 30s
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;

// Fake-data config
const TEST_TICK_MS = 150;   // one trade every 150 ms  ≈ 6-7 trades/second
const TEST_BASE_PRICE = 100;

/**
 * Test mode is active when:
 *  - VITE_TEST_MODE=true in .env, OR
 */
function isTestMode(): boolean {
  const envFlag = import.meta.env.VITE_TEST_MODE === 'true';
  return envFlag;
}

// ---------------------------------------------------------------------------

interface MarketContextValue {
  status: ConnectionStatus;
  lastTrade: TradeEvent | null;
  depth: DepthEvent | null;
  lastCanceled: CancelEvent | null;
  /** Raw trades from the initial HISTORY frame, oldest → newest. Null until received. */
  historyTrades: HistoryTradeEntry[] | null;
  error: string | null;
  testMode: boolean;
}

const MarketContext = createContext<MarketContextValue | null>(null);

// ---------------------------------------------------------------------------
// Test-mode provider — feeds a random-walk price stream without any WebSocket
// ---------------------------------------------------------------------------

function TestMarketProvider({ children }: { children: ReactNode }) {
  const [lastTrade, setLastTrade] = useState<TradeEvent | null>(null);
  const priceRef = useRef(TEST_BASE_PRICE);
  const tickRef  = useRef(0);

  useEffect(() => {
    testLog.info(
      `Test mode active — emitting fake TRADE events every ${TEST_TICK_MS}ms`,
      `(starting price $${TEST_BASE_PRICE})`,
    );

    const id = setInterval(() => {
      const delta = (Math.random() - 0.48) * 1.5;
      priceRef.current = Math.max(1, priceRef.current + delta);
      tickRef.current += 1;

      const trade: TradeEvent = {
        event: 'TRADE',
        price: Math.round(priceRef.current * 100) / 100,
        volume: Math.floor(Math.random() * 50) + 1,
      };

      testLog.debug(`tick #${tickRef.current}`, `price=$${trade.price}`, `vol=${trade.volume}`);
      setLastTrade(trade);
    }, TEST_TICK_MS);

    return () => {
      clearInterval(id);
      testLog.info('Test mode stopped.');
    };
  }, []);

  return (
    <MarketContext.Provider
      value={{ status: 'connected', lastTrade, depth: null, lastCanceled: null, historyTrades: null, error: null, testMode: true }}
    >
      {children}
    </MarketContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Live provider — connects to the real WebSocket backend
// ---------------------------------------------------------------------------

function LiveMarketProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [lastTrade, setLastTrade] = useState<TradeEvent | null>(null);
  const [depth, setDepth] = useState<DepthEvent | null>(null);
  const [lastCanceled, setLastCanceled] = useState<CancelEvent | null>(null);
  const [historyTrades, setHistoryTrades] = useState<HistoryTradeEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const wsRef         = useRef<WebSocket | null>(null);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmountedRef  = useRef(false);
  const msgCountRef   = useRef(0);

  const connect = useCallback(() => {
    if (unmountedRef.current) return;

    wsLog.info(`Connecting to ${WS_URL} …`);
    setStatus('connecting');
    setError(null);

    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      if (unmountedRef.current) { ws.close(); return; }
      retryCountRef.current = 0;
      msgCountRef.current   = 0;
      setStatus('connected');
      setError(null);
      wsLog.info('Connected ✓');
    };

    ws.onmessage = (ev: MessageEvent<string>) => {
      if (unmountedRef.current) return;
      msgCountRef.current += 1;

      try {
        const payload = JSON.parse(ev.data) as MarketEvent;

        if (payload.event === 'TRADE') {
          wsLog.debug(
            `msg #${msgCountRef.current} TRADE`,
            `price=$${payload.price}`,
            `vol=${payload.volume}`,
          );
          setLastTrade(payload);
        } else if (payload.event === 'DEPTH') {
          wsLog.debug(
            `msg #${msgCountRef.current} DEPTH`,
            `bids=${payload.bids.length}`,
            `asks=${payload.asks.length}`,
          );
          setDepth(payload);
        } else if (payload.event === 'CANCELED') {
          wsLog.debug(`msg #${msgCountRef.current} CANCELED`, payload.order_id);
          setLastCanceled(payload);
        } else if (payload.event === 'HISTORY') {
          wsLog.info(`Received HISTORY frame: ${payload.trades.length} trades`);
          setHistoryTrades(payload.trades);
        } else {
          wsLog.warn(`msg #${msgCountRef.current} unknown event`, ev.data);
        }
      } catch (err) {
        wsLog.warn('Malformed frame — could not parse JSON', ev.data, err);
      }
    };

    ws.onerror = (ev) => {
      if (unmountedRef.current) return;
      wsLog.error('WebSocket error', ev);
      setStatus('error');
      setError('WebSocket connection error.');
    };

    ws.onclose = (ev: CloseEvent) => {
      if (unmountedRef.current) return;

      if (ev.code === 1000) {
        wsLog.info(`Connection closed cleanly (code 1000). Total messages: ${msgCountRef.current}`);
        setStatus('disconnected');
        return;
      }

      const delay = Math.min(
        BACKOFF_BASE_MS * 2 ** retryCountRef.current,
        BACKOFF_MAX_MS,
      );
      retryCountRef.current += 1;

      wsLog.warn(
        `Disconnected (code ${ev.code}, reason: "${ev.reason || 'none'}").`,
        `Retry #${retryCountRef.current} in ${delay / 1000}s.`,
        `Total messages before disconnect: ${msgCountRef.current}`,
      );

      setStatus('disconnected');
      setError(`Disconnected. Reconnecting in ${Math.round(delay / 1000)}s…`);
      retryTimerRef.current = setTimeout(connect, delay);
    };
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    connect();

    return () => {
      unmountedRef.current = true;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      wsRef.current?.close(1000, 'component unmounted');
      wsLog.info('LiveMarketProvider unmounted — WebSocket closed.');
    };
  }, [connect]);

  return (
    <MarketContext.Provider value={{ status, lastTrade, depth, lastCanceled, historyTrades, error, testMode: false }}>
      {children}
    </MarketContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Public export — picks the right provider automatically
// ---------------------------------------------------------------------------

export function MarketProvider({ children }: { children: ReactNode }) {
  if (isTestMode()) {
    return <TestMarketProvider>{children}</TestMarketProvider>;
  }
  return <LiveMarketProvider>{children}</LiveMarketProvider>;
}

export function useMarket(): MarketContextValue {
  const ctx = useContext(MarketContext);
  if (!ctx) throw new Error('useMarket must be used inside <MarketProvider>');
  return ctx;
}
