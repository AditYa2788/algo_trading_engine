import { memo } from 'react';
import { OrderEntryForm } from './orders/OrderEntryForm';
import { OpenOrdersList } from './orders/OpenOrdersList';
import { theme } from '../theme';

/** Legacy vertical stack: entry form + open orders (layout shell uses them separately). */
function OrderPanelInner() {
  return (
    <div
      className="flex flex-col h-full overflow-hidden"
      style={{ backgroundColor: theme.bg.secondary }}
    >
      <div className="shrink-0 min-h-[13.75rem] max-h-[55%] overflow-hidden flex flex-col border-b" style={{ borderColor: theme.border }}>
        <OrderEntryForm />
      </div>
      <div className="flex-1 min-h-0">
        <OpenOrdersList />
      </div>
    </div>
  );
}

export const OrderPanel = memo(OrderPanelInner);
