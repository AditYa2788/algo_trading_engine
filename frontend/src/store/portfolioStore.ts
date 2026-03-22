import { create } from 'zustand';
import axios from 'axios';
import { useMarketStore } from './marketStore';
import { useAuthStore } from './authStore';
import { orderLog } from '../utils/logger';
import type { PortfolioEvent } from '../types/market';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';

export interface PortfolioState {
  cash:        number;
  position:    number;
  avgCost:     number;
  realizedPnl: number;
  loaded:      boolean;

  /** Fetch the current portfolio from the API (called once after login). */
  fetchInitial: () => Promise<void>;

  /** Overwrite state from a live WebSocket PORTFOLIO event. */
  _sync: (ev: PortfolioEvent) => void;
}

export const usePortfolioStore = create<PortfolioState>((set) => ({
  cash:        100_000,
  position:    0,
  avgCost:     0,
  realizedPnl: 0,
  loaded:      false,

  fetchInitial: async () => {
    try {
      const res = await axios.get<{
        portfolio: { cash: number; position: number; avg_cost: number; realized_pnl: number };
      }>(`${API_URL}/auth/me`);

      const p = res.data.portfolio;
      set({
        cash:        p.cash,
        position:    p.position,
        avgCost:     p.avg_cost,
        realizedPnl: p.realized_pnl,
        loaded:      true,
      });
      orderLog.info(`Portfolio seeded from API: cash=$${p.cash.toFixed(2)} pos=${p.position}`);
    } catch (err) {
      orderLog.warn('Failed to fetch initial portfolio — using defaults', err);
    }
  },

  _sync: (ev: PortfolioEvent) => {
    set({
      cash:        ev.cash,
      position:    ev.position,
      avgCost:     ev.avg_cost,
      realizedPnl: ev.realized_pnl,
      loaded:      true,
    });
  },
}));

// ── Cross-store subscriptions ────────────────────────────────────────────────

// Live updates: only process PORTFOLIO events for the logged-in user
useMarketStore.subscribe(
  (state) => state.lastPortfolio,
  (lastPortfolio) => {
    if (!lastPortfolio) return;
    const myUserId = useAuthStore.getState().userId;
    if (!myUserId || lastPortfolio.user_id !== myUserId) return;
    orderLog.info(
      `Portfolio update: cash=$${lastPortfolio.cash.toFixed(2)} ` +
      `pos=${lastPortfolio.position} pnl=$${lastPortfolio.realized_pnl.toFixed(2)}`,
    );
    usePortfolioStore.getState()._sync(lastPortfolio);
  },
);

// On login: fetch the persisted portfolio from Redis via API so the widget
// shows the correct state even before the first trade of this session.
useAuthStore.subscribe(
  (state) => state.accessToken,
  (accessToken) => {
    if (accessToken) {
      usePortfolioStore.getState().fetchInitial();
    }
  },
);
