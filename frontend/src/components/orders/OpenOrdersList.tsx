import { memo } from 'react';
import { useOrderStore, type MyOrder, type OrderStatus } from '../../store/orderStore';
import { theme } from '../../theme';
import { getDisplayTimeZone } from '../../utils/envEndpoints';

const DISPLAY_TZ = getDisplayTimeZone();
const TIME_OPTS: Intl.DateTimeFormatOptions = {
  hour:   '2-digit',
  minute: '2-digit',
  second: '2-digit',
  ...(DISPLAY_TZ ? { timeZone: DISPLAY_TZ } : {}),
};

const STATUS_COLOR: Record<OrderStatus, string> = {
  pending:   theme.status.connecting,
  active:    theme.status.connected,
  canceling: theme.status.connecting,
  filled:    theme.accent,
  canceled:  theme.text.muted,
  error:     theme.status.disconnected,
};

function statusBadgeLabel(status: OrderStatus): string {
  if (status === 'canceling') return 'QUEUED';
  return status.toUpperCase();
}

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
      {statusBadgeLabel(status)}
    </span>
  );
}

function OrderRow({ order, onCancel }: { order: MyOrder; onCancel: (id: string) => void }) {
  const time = new Date(order.timestamp * 1000).toLocaleTimeString(undefined, TIME_OPTS);
  const sideColor = order.side === 'BUY' ? theme.trade.bid : theme.trade.ask;
  const canCancel = order.status === 'active' || order.status === 'pending';

  return (
    <div
      className="flex items-center gap-1 border-b px-2 py-1.5 font-mono text-[10px] tabular-nums sm:gap-1.5 sm:text-[11px]"
      style={{ borderColor: theme.border }}
    >
      <span
        className="shrink-0 min-w-[5.5rem] whitespace-nowrap"
        style={{ color: theme.text.muted }}
      >
        {time}
      </span>
      <span className="shrink-0 w-[26px] font-semibold" style={{ color: sideColor }}>
        {order.side === 'BUY' ? 'B' : 'S'}
      </span>
      <span className="shrink-0 w-[54px] truncate" style={{ color: theme.text.secondary }}>
        {order.price !== null ? `$${order.price.toFixed(2)}` : 'MKT'}
      </span>
      <span className="shrink-0 w-[38px] text-right" style={{ color: theme.text.secondary }}>
        {order.qty}
      </span>
      <span className="flex-1 min-w-0 flex justify-center">
        <StatusBadge status={order.status} />
      </span>
      <span className="shrink-0 w-[44px] text-right">
        {canCancel ? (
          <button
            type="button"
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

function OrderHeaders() {
  return (
    <div
      className="flex shrink-0 items-center gap-1 border-b px-2 py-1 font-mono text-[9px] tabular-nums sm:gap-1.5 sm:text-[10px]"
      style={{ borderColor: theme.border, color: theme.text.muted }}
    >
      <span className="shrink-0 min-w-[5.5rem] whitespace-nowrap">Time</span>
      <span className="shrink-0 w-[26px]">Side</span>
      <span className="shrink-0 w-[54px]">Price</span>
      <span className="shrink-0 w-[38px] text-right">Qty</span>
      <span className="flex-1 text-center">Status</span>
      <span className="shrink-0 w-[44px]" />
    </div>
  );
}

function OpenOrdersListInner() {
  const orders      = useOrderStore((s) => s.orders);
  const cancelOrder = useOrderStore((s) => s.cancelOrder);

  return (
    <div
      className="flex flex-col h-full min-h-0 overflow-hidden"
      style={{ backgroundColor: theme.bg.secondary }}
    >
      <div
        className="flex shrink-0 items-center justify-between border-b px-2 py-1.5 sm:px-3"
        style={{ borderColor: theme.border }}
      >
        <span
          className="font-mono text-[11px] font-semibold uppercase tracking-wider font-ui sm:text-xs"
          style={{ color: theme.text.secondary }}
        >
          Open orders
        </span>
        <span className="font-mono text-[10px] tabular-nums sm:text-xs" style={{ color: theme.text.muted }}>
          {orders.length}
        </span>
      </div>
      <OrderHeaders />
      <div className="flex-1 min-h-0 overflow-y-auto">
        {orders.length === 0 ? (
          <div className="flex items-center justify-center h-full min-h-[80px]">
            <span className="text-xs font-mono" style={{ color: theme.text.muted }}>
              No orders yet
            </span>
          </div>
        ) : (
          orders.map((o) => <OrderRow key={o.order_id} order={o} onCancel={cancelOrder} />)
        )}
      </div>
    </div>
  );
}

export const OpenOrdersList = memo(OpenOrdersListInner);
