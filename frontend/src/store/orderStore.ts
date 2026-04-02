import { create } from 'zustand';
import axios from 'axios';
import { getApiBaseUrl } from '../utils/envEndpoints';
import { useMarketStore } from './marketStore';
import { useAuthStore } from './authStore';
import { orderLog } from '../utils/logger';
import { emitToast } from '../services/toastBus';
import { formatApiError } from '../utils/apiError';

const API_URL = getApiBaseUrl();
const SYMBOL  = import.meta.env.VITE_SYMBOL  ?? 'SYNTH';

// ── Types ─────────────────────────────────────────────────────────────────────

export type OrderSide   = 'BUY' | 'SELL';
export type OrderType   = 'LIMIT' | 'MARKET';
export type OrderStatus =
  | 'pending'
  | 'active'
  | 'canceling' // DELETE queued; wait for WS CANCELED (no optimistic cancel)
  | 'filled'
  | 'canceled'
  | 'error';

/** After HTTP cancel succeeds, how long to wait for WS CANCELED before reverting to active. */
const CANCEL_CONFIRM_TIMEOUT_MS = 15_000;

const cancelConfirmTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

function clearCancelTimeout(order_id: string) {
  const t = cancelConfirmTimeouts.get(order_id);
  if (t !== undefined) {
    clearTimeout(t);
    cancelConfirmTimeouts.delete(order_id);
  }
}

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

const pendingFilledIds = new Set<string>();
const userOrderIds = new Set<string>();

// ── Store shape ───────────────────────────────────────────────────────────────

interface OrderState {
  orders:      MyOrder[];
  placing:     boolean;
  placeError:  string | null;
  placeOrder:  (params: PlaceOrderParams) => Promise<boolean>;
  cancelOrder: (order_id: string) => Promise<void>;
  fetchOrders: () => Promise<void>;
  _syncFilled:   (order_id: string) => void;
  _syncCanceled: (order_id: string) => void;
}

// ── Store ─────────────────────────────────────────────────────────────────────

export const useOrderStore = create<OrderState>((set, get) => ({
  orders:     [],
  placing:    false,
  placeError: null,

  fetchOrders: async () => {
    try {
      const res = await axios.get<{
        orders: Array<{
          order_id: string;
          side: OrderSide;
          type: OrderType;
          price: number | null;
          qty: number;
          timestamp: number;
          status: string;
        }>;
      }>(`${API_URL}/api/orders`);

      const fetched: MyOrder[] = res.data.orders.map((o) => {
        userOrderIds.add(o.order_id);
        return {
          order_id:  o.order_id,
          side:      o.side,
          type:      o.type,
          price:     o.price,
          qty:       o.qty,
          timestamp: o.timestamp,
          status:    (o.status as OrderStatus) ?? 'active',
        };
      });

      set({ orders: fetched });
      orderLog.info(`Restored ${fetched.length} orders from server`);
    } catch (err) {
      orderLog.warn('Failed to fetch orders from server', err);
    }
  },

  _syncFilled: (order_id: string) => {
    pendingFilledIds.add(order_id);
    if (!userOrderIds.has(order_id)) return;

    const before = get().orders;
    const inStore = before.some((o) => o.order_id === order_id);
    if (inStore) {
      clearCancelTimeout(order_id);
      const wasOpen = before.some(
        (o) =>
          o.order_id === order_id &&
          (o.status === 'active' || o.status === 'pending' || o.status === 'canceling'),
      );
      orderLog.info(`FILLED confirmed for order ${order_id} — status → filled`);
      set((s) => ({
        orders: s.orders.map((o) =>
          o.order_id === order_id ? { ...o, status: 'filled' } : o,
        ),
      }));
      if (wasOpen) emitToast(`Order ${order_id.slice(0, 8)}… filled`, 'success');
    } else {
      orderLog.info(`FILLED buffered for order ${order_id} — HTTP 201 not yet received`);
    }
  },

  _syncCanceled: (order_id: string) => {
    if (!userOrderIds.has(order_id)) return;

    const before = get().orders;
    const inStore = before.some((o) => o.order_id === order_id);
    if (inStore) {
      clearCancelTimeout(order_id);
      const wasOpen = before.some(
        (o) =>
          o.order_id === order_id &&
          (o.status === 'active' || o.status === 'pending' || o.status === 'canceling'),
      );
      orderLog.info(`CANCELED confirmed for order ${order_id} — status → canceled`);
      set((s) => ({
        orders: s.orders.map((o) =>
          o.order_id === order_id ? { ...o, status: 'canceled' } : o,
        ),
      }));
      if (wasOpen) emitToast(`Order ${order_id.slice(0, 8)}… canceled`, 'info');
    } else {
      orderLog.warn(`CANCELED received for order ${order_id} — not found in local list`);
    }
  },

  placeOrder: async (params: PlaceOrderParams) => {
    set({ placing: true, placeError: null });

    const body = {
      symbol: SYMBOL,
      side:   params.side,
      type:   params.type,
      qty:    params.qty,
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

      userOrderIds.add(order_id);

      const alreadyFilled = pendingFilledIds.has(order_id);
      if (alreadyFilled) {
        pendingFilledIds.delete(order_id);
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
      emitToast(
        alreadyFilled
          ? `${params.side} ${params.qty} filled immediately`
          : `${params.side} ${params.qty} accepted`,
        alreadyFilled ? 'success' : 'info',
      );
      return true;
    } catch (err) {
      const msg = formatApiError(err);
      orderLog.error(`Place order failed: ${msg}`);
      // Inline only in OrderEntryForm — avoid duplicating the same text as a toast.
      set({ placeError: msg });
      return false;
    } finally {
      set({ placing: false });
    }
  },

  cancelOrder: async (order_id: string) => {
    orderLog.info(`Canceling ${order_id} — queued until WS CANCELED`);

    set((s) => ({
      orders: s.orders.map((o) =>
        o.order_id === order_id && (o.status === 'active' || o.status === 'pending')
          ? { ...o, status: 'canceling' }
          : o,
      ),
    }));

    clearCancelTimeout(order_id);
    const timeoutId = setTimeout(() => {
      cancelConfirmTimeouts.delete(order_id);
      const cur = get().orders.find((o) => o.order_id === order_id);
      if (cur?.status !== 'canceling') return;
      orderLog.warn(`CANCELED not received within ${CANCEL_CONFIRM_TIMEOUT_MS}ms for ${order_id}`);
      emitToast(`Cancel not confirmed — check order status`, 'error');
      set((s) => ({
        orders: s.orders.map((o) =>
          o.order_id === order_id && o.status === 'canceling'
            ? { ...o, status: 'active' }
            : o,
        ),
      }));
      void get().fetchOrders();
    }, CANCEL_CONFIRM_TIMEOUT_MS);
    cancelConfirmTimeouts.set(order_id, timeoutId);

    try {
      await axios.delete(`${API_URL}/api/orders/${order_id}`);
      orderLog.info(`Cancel request accepted at gateway for ${order_id} — awaiting CANCELED`);
    } catch (err) {
      clearCancelTimeout(order_id);
      const reason = formatApiError(err);
      orderLog.warn(`Cancel HTTP failed for ${order_id} (${reason})`);
      emitToast(`Cancel failed: ${reason}`, 'error');
      set((s) => ({
        orders: s.orders.map((o) =>
          o.order_id === order_id && o.status === 'canceling'
            ? { ...o, status: 'active' }
            : o,
        ),
      }));
    }
  },
}));

// ── Cross-store subscriptions ─────────────────────────────────────────────────

orderLog.info('Cross-store subscriptions active (FILLED + CANCELED + auth)');

useMarketStore.subscribe(
  (state) => state.lastFilled,
  (lastFilled) => {
    if (!lastFilled) return;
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

// Fetch persisted orders after login or session restore; clear on logout
let prevAuthToken: string | null = null;
useAuthStore.subscribe((state) => {
  const token = state.accessToken;
  if (!token) {
    pendingFilledIds.clear();
    userOrderIds.clear();
    cancelConfirmTimeouts.forEach((t) => clearTimeout(t));
    cancelConfirmTimeouts.clear();
    useOrderStore.setState({ orders: [], placeError: null });
    prevAuthToken = null;
    return;
  }
  if (token !== prevAuthToken) {
    useOrderStore.getState().fetchOrders();
  }
  prevAuthToken = token;
});
