import { create } from 'zustand';
import axios from 'axios';
import { useMarketStore } from './marketStore';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
const SYMBOL  = import.meta.env.VITE_SYMBOL  ?? 'SYNTH';

// Stable session user id — replaced by real auth in a future phase
const USER_ID = (() => {
  const key    = 'synth_user_id';
  const stored = sessionStorage.getItem(key);
  if (stored) return stored;
  const id = `trader_${Math.random().toString(36).slice(2, 8)}`;
  sessionStorage.setItem(key, id);
  return id;
})();

// ── Types (re-exported for component imports) ─────────────────────────────────

export type OrderSide   = 'BUY' | 'SELL';
export type OrderType   = 'LIMIT' | 'MARKET';
export type OrderStatus = 'pending' | 'active' | 'canceled' | 'error';

export interface MyOrder {
  order_id:  string;
  side:      OrderSide;
  type:      OrderType;
  price:     number | null;
  qty:       number;
  timestamp: number;
  status:    OrderStatus;
}

export interface PlaceOrderParams {
  side:   OrderSide;
  type:   OrderType;
  price?: number;
  qty:    number;
}

// ── Store shape ───────────────────────────────────────────────────────────────

interface OrderState {
  orders:      MyOrder[];
  placing:     boolean;
  placeError:  string | null;
  placeOrder:  (params: PlaceOrderParams) => Promise<void>;
  cancelOrder: (order_id: string) => Promise<void>;
  /** Internal: called by the market store subscription when engine confirms a cancel. */
  _syncCanceled: (order_id: string) => void;
}

// ── Store ─────────────────────────────────────────────────────────────────────

export const useOrderStore = create<OrderState>((set) => ({
  orders:     [],
  placing:    false,
  placeError: null,

  _syncCanceled: (order_id: string) => {
    set((s) => ({
      orders: s.orders.map((o) =>
        o.order_id === order_id ? { ...o, status: 'canceled' } : o,
      ),
    }));
  },

  placeOrder: async (params: PlaceOrderParams) => {
    set({ placing: true, placeError: null });

    const body = {
      user_id: USER_ID,
      symbol:  SYMBOL,
      side:    params.side,
      type:    params.type,
      qty:     params.qty,
      ...(params.type === 'LIMIT' && params.price !== undefined
        ? { price: params.price }
        : {}),
    };

    try {
      const res = await axios.post<{ order_id: string; timestamp: number }>(
        `${API_URL}/api/orders`,
        body,
      );

      const newOrder: MyOrder = {
        order_id:  res.data.order_id,
        side:      params.side,
        type:      params.type,
        price:     params.price ?? null,
        qty:       params.qty,
        timestamp: res.data.timestamp,
        status:    'active',
      };

      set((s) => ({ orders: [newOrder, ...s.orders] }));
    } catch (err) {
      let msg = 'Order failed.';
      if (axios.isAxiosError(err)) {
        msg = err.response?.data?.detail ?? err.message;
      }
      set({ placeError: msg });
    } finally {
      set({ placing: false });
    }
  },

  cancelOrder: async (order_id: string) => {
    // Optimistic update — mark as canceled immediately; WS will confirm
    set((s) => ({
      orders: s.orders.map((o) =>
        o.order_id === order_id ? { ...o, status: 'canceled' } : o,
      ),
    }));

    try {
      await axios.delete(`${API_URL}/api/orders/${order_id}`);
    } catch {
      // Roll back optimistic update if the HTTP request failed
      set((s) => ({
        orders: s.orders.map((o) =>
          o.order_id === order_id && o.status === 'canceled'
            ? { ...o, status: 'active' }
            : o,
        ),
      }));
    }
  },
}));

// ── Cross-store subscription ──────────────────────────────────────────────────
// When the matching engine confirms a cancellation via WebSocket (CANCELED event),
// propagate it into the order store without requiring any component wiring.

useMarketStore.subscribe(
  (state) => state.lastCanceled,
  (lastCanceled) => {
    if (!lastCanceled) return;
    useOrderStore.getState()._syncCanceled(lastCanceled.order_id);
  },
);
