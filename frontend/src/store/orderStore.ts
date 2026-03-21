import { create } from 'zustand';
import axios from 'axios';
import { useMarketStore } from './marketStore';
import { orderLog } from '../utils/logger';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
const SYMBOL  = import.meta.env.VITE_SYMBOL  ?? 'SYNTH';

const USER_ID = (() => {
  const key    = 'synth_user_id';
  const stored = sessionStorage.getItem(key);
  if (stored) return stored;
  const id = `trader_${Math.random().toString(36).slice(2, 8)}`;
  sessionStorage.setItem(key, id);
  return id;
})();

orderLog.info(`Session user_id = ${USER_ID}`);

// ── Types ─────────────────────────────────────────────────────────────────────

export type OrderSide   = 'BUY' | 'SELL';
export type OrderType   = 'LIMIT' | 'MARKET';
export type OrderStatus = 'pending' | 'active' | 'filled' | 'canceled' | 'error';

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

// ── Module-level hot-path buffers (NOT in Zustand state) ─────────────────────
//
// The engine runs in a separate process and publishes FILLED/CANCELED events
// over Redis Pub/Sub → WebSocket. Because Redis pub/sub + WebSocket is often
// FASTER than the HTTP round-trip back from the API gateway, the FILLED event
// for a user order can arrive BEFORE axios.post() resolves.
//
// Keeping these as plain module-level Sets means:
//  • Zero Zustand state updates for the ~80+/sec synthetic order fills
//  • No React re-renders for events that don't belong to the user
//  • O(1) lookup at every WebSocket message

/** order_ids the engine has filled — populated even before the HTTP 201 arrives */
const pendingFilledIds = new Set<string>();

/** order_ids the user has placed this session — gate to skip synthetic fills */
const userOrderIds = new Set<string>();

// ── Store shape ───────────────────────────────────────────────────────────────

interface OrderState {
  orders:      MyOrder[];
  placing:     boolean;
  placeError:  string | null;
  placeOrder:  (params: PlaceOrderParams) => Promise<void>;
  cancelOrder: (order_id: string) => Promise<void>;
  _syncFilled:   (order_id: string) => void;
  _syncCanceled: (order_id: string) => void;
}

// ── Store ─────────────────────────────────────────────────────────────────────

export const useOrderStore = create<OrderState>((set, get) => ({
  orders:     [],
  placing:    false,
  placeError: null,

  // ── Called on every FILLED WebSocket event (~80+/sec) ────────────────────
  _syncFilled: (order_id: string) => {
    // Always buffer — the order may not be in the store yet (WS > HTTP race)
    pendingFilledIds.add(order_id);

    // Gate: skip Zustand state update for synthetic orders entirely.
    // Without this, 80+ set() calls/sec would clone the orders array and
    // re-render every subscriber on every synthetic fill.
    if (!userOrderIds.has(order_id)) return;

    const inStore = get().orders.some((o) => o.order_id === order_id);
    if (inStore) {
      orderLog.info(`✔ FILLED confirmed for order ${order_id} — status → filled`);
      set((s) => ({
        orders: s.orders.map((o) =>
          o.order_id === order_id ? { ...o, status: 'filled' } : o,
        ),
      }));
    } else {
      // Order not in store yet — buffered in pendingFilledIds.
      // placeOrder() will pick it up when the HTTP response arrives.
      orderLog.info(`✔ FILLED buffered for order ${order_id} — HTTP 201 not yet received`);
    }
  },

  // ── Called on every CANCELED WebSocket event ─────────────────────────────
  _syncCanceled: (order_id: string) => {
    if (!userOrderIds.has(order_id)) return;   // not a user order — skip

    const inStore = get().orders.some((o) => o.order_id === order_id);
    if (inStore) {
      orderLog.info(`✖ CANCELED confirmed for order ${order_id} — status → canceled`);
      set((s) => ({
        orders: s.orders.map((o) =>
          o.order_id === order_id ? { ...o, status: 'canceled' } : o,
        ),
      }));
    } else {
      orderLog.warn(`✖ CANCELED received for order ${order_id} — not found in local list`);
    }
  },

  // ── Place order ───────────────────────────────────────────────────────────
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

    orderLog.info(
      `Placing ${params.side} ${params.type}`,
      `qty=${params.qty}`,
      params.type === 'LIMIT' ? `price=${params.price}` : 'at market',
    );

    try {
      const res = await axios.post<{ order_id: string; timestamp: number }>(
        `${API_URL}/api/orders`,
        body,
      );

      const { order_id, timestamp } = res.data;
      orderLog.info(`Gateway accepted → order_id=${order_id}`);

      // Register as a user order BEFORE checking pendingFilledIds so that
      // any concurrent _syncFilled call can now match against userOrderIds.
      userOrderIds.add(order_id);

      // Race condition check: did the FILLED event beat the HTTP response?
      const alreadyFilled = pendingFilledIds.has(order_id);
      if (alreadyFilled) {
        pendingFilledIds.delete(order_id);  // clean up buffer
        orderLog.info(`[RACE] FILLED arrived before HTTP 201 for ${order_id} — born filled`);
      } else {
        orderLog.info(`[OK] order ${order_id} → active (FILLED not yet received)`);
      }

      const newOrder: MyOrder = {
        order_id,
        side:      params.side,
        type:      params.type,
        price:     params.price ?? null,
        qty:       params.qty,
        timestamp,
        status:    alreadyFilled ? 'filled' : 'active',
      };

      set((s) => ({ orders: [newOrder, ...s.orders] }));
    } catch (err) {
      let msg = 'Order failed.';
      if (axios.isAxiosError(err)) {
        msg = err.response?.data?.detail ?? err.message;
      }
      orderLog.error(`Place order failed: ${msg}`);
      set({ placeError: msg });
    } finally {
      set({ placing: false });
    }
  },

  // ── Cancel order ──────────────────────────────────────────────────────────
  cancelOrder: async (order_id: string) => {
    orderLog.info(`Canceling ${order_id} (optimistic)`);

    set((s) => ({
      orders: s.orders.map((o) =>
        o.order_id === order_id ? { ...o, status: 'canceled' } : o,
      ),
    }));

    try {
      await axios.delete(`${API_URL}/api/orders/${order_id}`);
      orderLog.info(`Cancel queued at gateway for ${order_id}`);
    } catch (err) {
      let reason = 'unknown';
      if (axios.isAxiosError(err)) reason = err.response?.data?.detail ?? err.message;
      orderLog.warn(`Cancel HTTP failed for ${order_id} (${reason}) — rolling back`);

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

// ── Cross-store subscriptions ─────────────────────────────────────────────────

orderLog.info('Cross-store subscriptions active (FILLED + CANCELED)');

useMarketStore.subscribe(
  (state) => state.lastFilled,
  (lastFilled) => {
    if (!lastFilled) return;
    // Log only user-order hits to avoid spamming 80+/sec synthetic fills
    if (userOrderIds.has(lastFilled.order_id)) {
      orderLog.info(`[WS→sub] FILLED for USER order ${lastFilled.order_id}`);
    }
    useOrderStore.getState()._syncFilled(lastFilled.order_id);
  },
);

useMarketStore.subscribe(
  (state) => state.lastCanceled,
  (lastCanceled) => {
    if (!lastCanceled) return;
    orderLog.info(`[WS→sub] CANCELED ${lastCanceled.order_id}`);
    useOrderStore.getState()._syncCanceled(lastCanceled.order_id);
  },
);
