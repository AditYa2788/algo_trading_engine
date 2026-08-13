import { create } from 'zustand';
import axios from 'axios';
import { useMarketStore } from './marketStore';
import { useAuthStore } from './authStore';
import { getApiBaseUrl } from '../utils/envEndpoints';
import { orderLog } from '../utils/logger';
import type { PortfolioEvent } from '../types/market';

const API_URL = getApiBaseUrl();

export interface PortfolioState {
  cash:        number;
  position:    number;
  avgCost:     number;
  realizedPnl: number;
  held:        number;
  loaded:      boolean;

  fetchInitial: () => Promise<void>;
  _sync: (ev: PortfolioEvent) => void;
}

export const usePortfolioStore = create<PortfolioState>((set) => ({
  /** Do not default to STARTING_CAPITAL — that made the UI show $100k before Redis matched (gateway rejects). */
  cash:        0,
  position:    0,
  avgCost:     0,
  realizedPnl: 0,
  held:        0,
  loaded:      false,

  fetchInitial: async () => {
    try {
      const res = await axios.get<{
        portfolio: { cash: number; position: number; avg_cost: number; realized_pnl: number; held: number };
      }>(`${API_URL}/auth/me`);

      const p = res.data.portfolio;
      set({
        cash:        p.cash,
        position:    p.position,
        avgCost:     p.avg_cost,
        realizedPnl: p.realized_pnl,
        held:        p.held ?? 0,
        loaded:      true,
      });
      orderLog.info(`Portfolio seeded: cash=$${p.cash.toFixed(2)} held=$${(p.held ?? 0).toFixed(2)} pos=${p.position}`);
    } catch (err) {
      orderLog.warn('Failed to fetch initial portfolio — balances unknown until WebSocket', err);
      set({ loaded: true });
    }
  },

  _sync: (ev: PortfolioEvent) => {
    set({
      cash:        ev.cash,
      position:    ev.position,
      avgCost:     ev.avg_cost,
      realizedPnl: ev.realized_pnl,
      held:        ev.held ?? 0,
      loaded:      true,
    });
  },
}));

// ── Cross-store subscriptions ────────────────────────────────────────────────

useMarketStore.subscribe(
  (state) => state.lastPortfolio,
  (lastPortfolio) => {
    if (!lastPortfolio) return;
    const myUserId = useAuthStore.getState().userId;
    if (!myUserId || lastPortfolio.user_id !== myUserId) return;
    orderLog.info(
      `Portfolio WS: cash=$${lastPortfolio.cash.toFixed(2)} ` +
      `held=$${(lastPortfolio.held ?? 0).toFixed(2)} ` +
      `pos=${lastPortfolio.position} pnl=$${lastPortfolio.realized_pnl.toFixed(2)}`,
    );
    usePortfolioStore.getState()._sync(lastPortfolio);
  },
);

let prevToken: string | null = null;
useAuthStore.subscribe((state) => {
  const token = state.accessToken;
  if (!token) {
    usePortfolioStore.setState({
      cash:        0,
      position:    0,
      avgCost:     0,
      realizedPnl: 0,
      held:        0,
      loaded:      false,
    });
    prevToken = null;
    return;
  }
  if (token !== prevToken) {
    usePortfolioStore.getState().fetchInitial();
  }
  prevToken = token;
});
