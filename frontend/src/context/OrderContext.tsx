import axios from 'axios';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { useMarket } from './MarketContext';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
const SYMBOL  = import.meta.env.VITE_SYMBOL  ?? 'SYNTH';

// Stable user id for this session — replaced by real auth later
const USER_ID = (() => {
  const key = 'synth_user_id';
  const stored = sessionStorage.getItem(key);
  if (stored) return stored;
  const id = `trader_${Math.random().toString(36).slice(2, 8)}`;
  sessionStorage.setItem(key, id);
  return id;
})();

// ── Types ────────────────────────────────────────────────────────────────────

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

interface OrderContextValue {
  orders:      MyOrder[];
  placing:     boolean;
  placeError:  string | null;
  placeOrder:  (params: PlaceOrderParams) => Promise<void>;
  cancelOrder: (order_id: string) => Promise<void>;
}

// ── Context ──────────────────────────────────────────────────────────────────

const OrderContext = createContext<OrderContextValue | null>(null);

export function OrderProvider({ children }: { children: ReactNode }) {
  const { lastCanceled } = useMarket();

  const [orders,     setOrders]     = useState<MyOrder[]>([]);
  const [placing,    setPlacing]    = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);

  // When the engine confirms a cancellation via WebSocket, mark that order
  useEffect(() => {
    if (!lastCanceled) return;
    setOrders(prev =>
      prev.map(o =>
        o.order_id === lastCanceled.order_id
          ? { ...o, status: 'canceled' }
          : o,
      ),
    );
  }, [lastCanceled]);

  const placeOrder = useCallback(async (params: PlaceOrderParams) => {
    setPlacing(true);
    setPlaceError(null);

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

      setOrders(prev => [newOrder, ...prev]);
    } catch (err) {
      let msg = 'Order failed.';
      if (axios.isAxiosError(err)) {
        msg = err.response?.data?.detail ?? err.message;
      }
      setPlaceError(msg);
    } finally {
      setPlacing(false);
    }
  }, []);

  const cancelOrder = useCallback(async (order_id: string) => {
    // Optimistic update — mark as canceled immediately; WS will confirm
    setOrders(prev =>
      prev.map(o => (o.order_id === order_id ? { ...o, status: 'canceled' } : o)),
    );

    try {
      await axios.delete(`${API_URL}/api/orders/${order_id}`);
    } catch (err) {
      // If the cancel request failed, roll back the optimistic update
      setOrders(prev =>
        prev.map(o =>
          o.order_id === order_id && o.status === 'canceled'
            ? { ...o, status: 'active' }
            : o,
        ),
      );
    }
  }, []);

  return (
    <OrderContext.Provider value={{ orders, placing, placeError, placeOrder, cancelOrder }}>
      {children}
    </OrderContext.Provider>
  );
}

export function useOrders(): OrderContextValue {
  const ctx = useContext(OrderContext);
  if (!ctx) throw new Error('useOrders must be used inside <OrderProvider>');
  return ctx;
}
