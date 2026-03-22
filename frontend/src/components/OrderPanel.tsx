import { useState } from 'react';
import { useOrderStore } from '../store/orderStore';
import type { OrderSide, OrderType, MyOrder, OrderStatus } from '../store/orderStore';
import { useMarketStore } from '../store/marketStore';
import { theme } from '../theme';

// ── Status badge ─────────────────────────────────────────────────────────────

const STATUS_COLOR: Record<OrderStatus, string> = {
  pending:  theme.status.connecting,
  active:   theme.status.connected,
  filled:   theme.accent,
  canceled: theme.text.muted,
  error:    theme.status.disconnected,
};

function StatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span
      className="text-[10px] font-mono px-1 py-px rounded whitespace-nowrap"
      style={{
        color:           STATUS_COLOR[status],
        backgroundColor: STATUS_COLOR[status] + '18',
        border:          `1px solid ${STATUS_COLOR[status]}40`,
      }}
    >
      {status.toUpperCase()}
    </span>
  );
}

// ── Order row ─────────────────────────────────────────────────────────────────

function OrderRow({ order, onCancel }: { order: MyOrder; onCancel: (id: string) => void }) {
  const time = new Date(order.timestamp * 1000).toLocaleTimeString([], {
    hour:   '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const sideColor = order.side === 'BUY' ? theme.chart.bull : theme.chart.bear;
  const canCancel = order.status === 'active' || order.status === 'pending';

  return (
    <div
      className="flex items-center gap-1.5 px-2 py-1.5 border-b text-[11px] font-mono"
      style={{ borderColor: theme.border }}
    >
      <span className="shrink-0 w-[52px] tabular-nums" style={{ color: theme.text.muted }}>
        {time}
      </span>
      <span className="shrink-0 w-[26px] font-semibold" style={{ color: sideColor }}>
        {order.side === 'BUY' ? 'B' : 'S'}
      </span>
      <span className="shrink-0 w-[54px] tabular-nums truncate" style={{ color: theme.text.secondary }}>
        {order.price !== null ? `$${order.price.toFixed(2)}` : 'MKT'}
      </span>
      <span className="shrink-0 w-[38px] tabular-nums text-right" style={{ color: theme.text.secondary }}>
        {order.qty}
      </span>
      <span className="flex-1 min-w-0 flex justify-center">
        <StatusBadge status={order.status} />
      </span>
      <span className="shrink-0 w-[44px] text-right">
        {canCancel ? (
          <button
            onClick={() => onCancel(order.order_id)}
            className="text-[10px] font-mono px-1 py-px rounded transition-colors"
            style={{
              color:           theme.status.disconnected,
              backgroundColor: theme.status.disconnected + '15',
              border:          `1px solid ${theme.status.disconnected}40`,
              cursor:          'pointer',
            }}
          >
            Cancel
          </button>
        ) : null}
      </span>
    </div>
  );
}

// ── Column headers ───────────────────────────────────────────────────────────

function OrderHeaders() {
  return (
    <div
      className="flex items-center gap-1.5 px-2 py-1 shrink-0 border-b text-[10px] font-mono"
      style={{ borderColor: theme.border, color: theme.text.muted }}
    >
      <span className="shrink-0 w-[52px]">Time</span>
      <span className="shrink-0 w-[26px]">Side</span>
      <span className="shrink-0 w-[54px]">Price</span>
      <span className="shrink-0 w-[38px] text-right">Qty</span>
      <span className="flex-1 text-center">Status</span>
      <span className="shrink-0 w-[44px]" />
    </div>
  );
}

// ── Order form ────────────────────────────────────────────────────────────────

export function OrderPanel() {
  const orders     = useOrderStore((s) => s.orders);
  const placing    = useOrderStore((s) => s.placing);
  const placeError = useOrderStore((s) => s.placeError);
  const placeOrder  = useOrderStore((s) => s.placeOrder);
  const cancelOrder = useOrderStore((s) => s.cancelOrder);
  const lastTrade   = useMarketStore((s) => s.lastTrade);

  const [side,      setSide]      = useState<OrderSide>('BUY');
  const [orderType, setOrderType] = useState<OrderType>('LIMIT');
  const [priceStr,  setPriceStr]  = useState('');
  const [qtyStr,    setQtyStr]    = useState('');

  const isBuy = side === 'BUY';

  const handleSubmit = async () => {
    const qty = parseFloat(qtyStr);
    if (!qty || qty <= 0) return;

    if (orderType === 'LIMIT') {
      const price = parseFloat(priceStr);
      if (!price || price <= 0) return;
      await placeOrder({ side, type: 'LIMIT', price, qty });
    } else {
      await placeOrder({ side, type: 'MARKET', qty });
    }

    setPriceStr('');
    setQtyStr('');
  };

  const fillMarketPrice = () => {
    if (lastTrade) setPriceStr(lastTrade.price.toFixed(2));
  };

  const inputStyle: React.CSSProperties = {
    backgroundColor: theme.bg.primary,
    border:          `1px solid ${theme.border}`,
    color:           theme.text.primary,
    borderRadius:    4,
    padding:         '4px 8px',
    fontFamily:      'monospace',
    fontSize:        12,
    width:           '100%',
    outline:         'none',
  };

  return (
    <div
      className="flex flex-col h-full overflow-hidden"
      style={{ backgroundColor: theme.bg.secondary }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-3 py-2 shrink-0 border-b"
        style={{ borderColor: theme.border }}
      >
        <span
          className="text-xs font-mono font-semibold tracking-wider uppercase"
          style={{ color: theme.text.secondary }}
        >
          Place Order
        </span>
        <span className="text-xs font-mono" style={{ color: theme.text.muted }}>
          SYNTH/USD
        </span>
      </div>

      {/* Form */}
      <div className="shrink-0 px-3 py-2 flex flex-col gap-2">

        {/* BUY / SELL toggle */}
        <div className="flex rounded overflow-hidden border" style={{ borderColor: theme.border }}>
          {(['BUY', 'SELL'] as OrderSide[]).map(s => {
            const active = side === s;
            const col    = s === 'BUY' ? theme.chart.bull : theme.chart.bear;
            return (
              <button
                key={s}
                onClick={() => setSide(s)}
                className="flex-1 py-1 text-xs font-mono font-bold transition-colors"
                style={{
                  backgroundColor: active ? col + '28' : 'transparent',
                  color:           active ? col : theme.text.muted,
                  borderBottom:    active ? `2px solid ${col}` : '2px solid transparent',
                  cursor:          'pointer',
                }}
              >
                {s}
              </button>
            );
          })}
        </div>

        {/* LIMIT / MARKET toggle */}
        <div className="flex gap-1">
          {(['LIMIT', 'MARKET'] as OrderType[]).map(t => {
            const active = orderType === t;
            return (
              <button
                key={t}
                onClick={() => setOrderType(t)}
                className="flex-1 py-0.5 text-xs font-mono rounded transition-colors"
                style={{
                  backgroundColor: active ? theme.bg.tertiary : 'transparent',
                  color:           active ? theme.text.primary : theme.text.muted,
                  border:          `1px solid ${active ? theme.border : 'transparent'}`,
                  cursor:          'pointer',
                }}
              >
                {t}
              </button>
            );
          })}
        </div>

        {/* Price (only for LIMIT) */}
        {orderType === 'LIMIT' && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-mono" style={{ color: theme.text.muted }}>
                Price
              </label>
              {lastTrade && (
                <button
                  onClick={fillMarketPrice}
                  className="text-xs font-mono"
                  style={{ color: theme.accent, cursor: 'pointer', background: 'none', border: 'none' }}
                >
                  fill ${lastTrade.price.toFixed(2)}
                </button>
              )}
            </div>
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="0.00"
              value={priceStr}
              onChange={e => setPriceStr(e.target.value)}
              style={inputStyle}
            />
          </div>
        )}

        {/* Quantity */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-mono" style={{ color: theme.text.muted }}>
            Quantity
          </label>
          <input
            type="number"
            min="0"
            step="1"
            placeholder="0"
            value={qtyStr}
            onChange={e => setQtyStr(e.target.value)}
            style={inputStyle}
          />
        </div>

        {/* Error */}
        {placeError && (
          <span className="text-xs font-mono break-words" style={{ color: theme.status.disconnected }}>
            {placeError}
          </span>
        )}

        {/* Submit */}
        <button
          onClick={handleSubmit}
          disabled={placing}
          className="w-full py-1.5 text-xs font-mono font-bold rounded transition-colors"
          style={{
            backgroundColor: isBuy
              ? (placing ? theme.chart.bull + '60' : theme.chart.bull + '28')
              : (placing ? theme.chart.bear + '60' : theme.chart.bear + '28'),
            color:           isBuy ? theme.chart.bull : theme.chart.bear,
            border:          `1px solid ${isBuy ? theme.chart.bull : theme.chart.bear}`,
            cursor:          placing ? 'not-allowed' : 'pointer',
          }}
        >
          {placing ? 'Placing…' : `${side} SYNTH`}
        </button>

      </div>

      {/* My Orders */}
      <div
        className="flex flex-col flex-1 min-h-0 border-t"
        style={{ borderColor: theme.border }}
      >
        <div
          className="flex items-center justify-between px-3 py-1.5 shrink-0 border-b"
          style={{ borderColor: theme.border }}
        >
          <span className="text-xs font-mono font-semibold uppercase tracking-wider"
            style={{ color: theme.text.secondary }}>
            My Orders
          </span>
          <span className="text-xs font-mono" style={{ color: theme.text.muted }}>
            {orders.length} total
          </span>
        </div>

        <OrderHeaders />

        <div className="flex-1 overflow-y-auto">
          {orders.length === 0 ? (
            <div className="flex items-center justify-center h-full">
              <span className="text-xs font-mono" style={{ color: theme.text.muted }}>
                No orders yet
              </span>
            </div>
          ) : (
            orders.map(o => (
              <OrderRow key={o.order_id} order={o} onCancel={cancelOrder} />
            ))
          )}
        </div>
      </div>

    </div>
  );
}
