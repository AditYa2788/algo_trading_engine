import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import type {
  CancelEvent,
  ConnectionStatus,
  DepthEvent,
  FilledEvent,
  HistoryTradeEntry,
  MarketEvent,
  PortfolioEvent,
  TradeEvent,
  TradeTakerSide,
} from '../types/market';
import { getWebSocketMarketUrl } from '../utils/envEndpoints';
import { wsLog, testLog } from '../utils/logger';
/** First retry 400ms; caps at 5s so a few failures do not cost ~15s (1+2+4+8). */
const BACKOFF_BASE_MS = 400;
const BACKOFF_MAX_MS  = 5_000;
const TEST_TICK_MS    = 150;
const TEST_BASE_PRICE = 100;

function isTestMode(): boolean {
  return import.meta.env.VITE_TEST_MODE === 'true';
}

// ── Store shape ───────────────────────────────────────────────────────────────

export interface MarketState {
  status:        ConnectionStatus;
  lastTrade:     TradeEvent | null;
  depth:         DepthEvent | null;
  lastCanceled:  CancelEvent | null;
  lastFilled:    FilledEvent | null;
  lastPortfolio: PortfolioEvent | null;
  historyTrades: HistoryTradeEntry[] | null;
  error:         string | null;
  testMode:      boolean;
  /** Call once on app mount. Returns the cleanup / disconnect function. */
  connect: () => () => void;
}

type SetMarket = (partial: Partial<MarketState>) => void;

// ── WebSocket side-effect (live mode) ────────────────────────────────────────

function startLiveMode(set: SetMarket): () => void {
  let retryCount = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let ws: WebSocket | null = null;
  let unmounted = false;
  let msgCount  = 0;

  function connect() {
    if (unmounted) return;

    const wsUrl = getWebSocketMarketUrl();
    wsLog.info(`Connecting to ${wsUrl} …`);
    set({ status: 'connecting', error: null });

    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      if (unmounted) { ws?.close(); return; }
      retryCount = 0;
      msgCount   = 0;
      set({ status: 'connected', error: null });
      wsLog.info('Connected ✓');
    };

    ws.onmessage = (ev: MessageEvent<string>) => {
      if (unmounted) return;
      msgCount++;

      try {
        const payload = JSON.parse(ev.data) as MarketEvent;
        const evName = payload.event;

        if (evName === 'TRADE') {
          wsLog.debug(`msg #${msgCount} TRADE`, `price=$${payload.price}`, `vol=${payload.volume}`);
          set({ lastTrade: payload });
        } else if (evName === 'DEPTH') {
          wsLog.debug(`msg #${msgCount} DEPTH`, `bids=${payload.bids.length}`, `asks=${payload.asks.length}`);
          set({ depth: payload });
        } else if (evName === 'CANCELED') {
          wsLog.info(`msg #${msgCount} CANCELED order=${payload.order_id}`);
          set({ lastCanceled: payload });
        } else if (evName === 'FILLED') {
          wsLog.info(`msg #${msgCount} FILLED  order=${payload.order_id}`);
          set({ lastFilled: payload });
        } else if (evName === 'PORTFOLIO') {
          wsLog.debug(`msg #${msgCount} PORTFOLIO user=${payload.user_id}`);
          set({ lastPortfolio: payload });
        } else if (evName === 'HISTORY') {
          wsLog.info(`Received HISTORY frame: ${payload.trades.length} trades`);
          set({ historyTrades: payload.trades });
        } else {
          wsLog.warn(`msg #${msgCount} unknown event`, ev.data);
        }
      } catch (err) {
        wsLog.warn('Malformed frame — could not parse JSON', ev.data, err);
      }
    };

    ws.onerror = () => {
      if (unmounted) return;
      wsLog.error('WebSocket error');
      set({ status: 'error', error: 'WebSocket connection error.' });
    };

    ws.onclose = (ev: CloseEvent) => {
      if (unmounted) return;

      if (ev.code === 1000) {
        wsLog.info(`Connection closed cleanly. Total messages: ${msgCount}`);
        set({ status: 'disconnected' });
        return;
      }

      const delay = Math.min(BACKOFF_BASE_MS * 2 ** retryCount, BACKOFF_MAX_MS);
      retryCount++;

      wsLog.warn(
        `Disconnected (code ${ev.code}).`,
        `Retry #${retryCount} in ${delay / 1000}s.`,
        `Total messages: ${msgCount}`,
      );

      set({
        status: 'disconnected',
        error:  `Disconnected. Reconnecting in ${Math.round(delay / 1000)}s…`,
      });
      retryTimer = setTimeout(connect, delay);
    };
  }

  connect();

  return () => {
    unmounted = true;
    if (retryTimer) clearTimeout(retryTimer);
    ws?.close(1000, 'app unmounted');
    wsLog.info('WebSocket closed — app unmounted.');
  };
}

// ── Fake ticker (test mode) ───────────────────────────────────────────────────

function startTestMode(set: SetMarket): () => void {
  let price = TEST_BASE_PRICE;
  let tick  = 0;

  testLog.info(
    `Test mode active — emitting fake TRADE events every ${TEST_TICK_MS}ms`,
    `(starting price $${TEST_BASE_PRICE})`,
  );

  set({ status: 'connected' });

  const id = setInterval(() => {
    const delta = (Math.random() - 0.48) * 1.5;
    price = Math.max(1, price + delta);
    tick++;

    const taker_side: TradeTakerSide = tick % 2 === 0 ? 'BUY' : 'SELL';
    const trade: TradeEvent = {
      event:       'TRADE',
      price:       Math.round(price * 100) / 100,
      volume:      Math.floor(Math.random() * 50) + 1,
      taker_side,
      ts:          Date.now() / 1000,
    };

    testLog.debug(`tick #${tick}`, `price=$${trade.price}`, `vol=${trade.volume}`);
    set({ lastTrade: trade });
  }, TEST_TICK_MS);

  return () => {
    clearInterval(id);
    testLog.info('Test mode stopped.');
  };
}

// ── Store ─────────────────────────────────────────────────────────────────────

export const useMarketStore = create<MarketState>()(
  subscribeWithSelector((set) => ({
    status:        'connecting',
    lastTrade:     null,
    depth:         null,
    lastCanceled:  null,
    lastFilled:    null,
    lastPortfolio: null,
    historyTrades: null,
    error:         null,
    testMode:      isTestMode(),

    connect: () => {
      if (isTestMode()) return startTestMode(set);
      return startLiveMode(set);
    },
  })),
);
