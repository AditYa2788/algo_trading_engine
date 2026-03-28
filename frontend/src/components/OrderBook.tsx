import { memo, useMemo } from 'react';
import { useMarketStore } from '../store/marketStore';
import { theme } from '../theme';
import { useOrderBookFlash, type BookFlashDir } from '../hooks/useOrderBookFlash';

const MAX_LEVELS = 10;

function flashClass(side: 'bid' | 'ask', dir: BookFlashDir | undefined): string {
  if (!dir) return '';
  if (side === 'bid') return dir === 'up' ? 'ob-flash-bid-up' : 'ob-flash-bid-down';
  return dir === 'up' ? 'ob-flash-ask-up' : 'ob-flash-ask-down';
}

const Row = memo(function Row({
  price,
  qty,
  maxQty,
  side,
  flash,
}: {
  price: number;
  qty: number;
  maxQty: number;
  side: 'bid' | 'ask';
  flash: BookFlashDir | undefined;
}) {
  const color  = side === 'bid' ? theme.trade.bid : theme.trade.ask;
  const barPct = (qty / maxQty) * 100;
  const fc     = flashClass(side, flash);

  return (
    <div
      className={`relative flex items-center px-2 py-px ${fc}`}
      style={{ minHeight: '19px' }}
    >
      <span
        className="absolute inset-y-0"
        style={{
          [side === 'bid' ? 'right' : 'left']: 0,
          width: `${barPct}%`,
          backgroundColor: color,
          opacity: 0.13,
        }}
      />
      <span className="relative flex-1 text-xs font-mono tabular-nums" style={{ color }}>
        {price.toFixed(2)}
      </span>
      <span
        className="relative text-xs font-mono tabular-nums"
        style={{ color: theme.text.secondary }}
      >
        {qty.toLocaleString()}
      </span>
    </div>
  );
});

function OrderBookInner() {
  const depth     = useMarketStore((s) => s.depth);
  const lastTrade = useMarketStore((s) => s.lastTrade);
  const flashes   = useOrderBookFlash(depth);

  const { asks, bids, maxQty, spreadPct, noData } = useMemo(() => {
    const a = depth
      ? [...depth.asks].sort((x, y) => x[0] - y[0]).slice(0, MAX_LEVELS)
      : [];
    const b = depth
      ? [...depth.bids].sort((x, y) => y[0] - x[0]).slice(0, MAX_LEVELS)
      : [];
    const mq = Math.max(...a.map(([, q]) => q), ...b.map(([, q]) => q), 1);
    const spread = a.length && b.length ? a[0][0] - b[0][0] : null;
    const sp =
      spread !== null && b.length && b[0][0] > 0
        ? ((spread / b[0][0]) * 100).toFixed(3)
        : null;
    return { asks: a, bids: b, maxQty: mq, spreadPct: sp, noData: !depth };
  }, [depth]);

  const symbol = import.meta.env.VITE_SYMBOL ?? 'SYNTH';

  return (
    <div
      className="flex flex-col h-full overflow-hidden text-xs"
      style={{ backgroundColor: theme.bg.secondary }}
    >
      <div
        className="flex items-center justify-between px-3 py-2 shrink-0 border-b"
        style={{ borderColor: theme.border }}
      >
        <span
          className="font-mono font-semibold tracking-wider uppercase font-ui"
          style={{ color: theme.text.secondary }}
        >
          Order book
        </span>
        <span className="font-mono tabular-nums" style={{ color: theme.text.muted }}>
          {symbol}/USD
        </span>
      </div>

      <div
        className="flex items-center justify-between px-3 py-1.5 shrink-0 border-b"
        style={{ borderColor: theme.border, backgroundColor: theme.bg.primary }}
      >
        <span
          className="font-mono font-bold text-sm tabular-nums"
          style={{ color: theme.text.primary }}
        >
          {lastTrade ? `$${lastTrade.price.toFixed(2)}` : '—'}
        </span>
        {spreadPct !== null && (
          <span className="font-mono tabular-nums" style={{ color: theme.text.muted }}>
            spread&nbsp;{spreadPct}%
          </span>
        )}
      </div>

      <div
        className="grid grid-cols-2 shrink-0 border-b"
        style={{ borderColor: theme.border }}
      >
        <div
          className="flex items-center gap-1 px-2 py-1 border-r"
          style={{ borderColor: theme.border }}
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: theme.trade.bid }}
          />
          <span className="font-mono font-semibold font-ui" style={{ color: theme.trade.bid }}>
            BID
          </span>
          <span className="ml-auto font-mono" style={{ color: theme.text.muted }}>
            Qty
          </span>
        </div>
        <div className="flex items-center gap-1 px-2 py-1">
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: theme.trade.ask }}
          />
          <span className="font-mono font-semibold font-ui" style={{ color: theme.trade.ask }}>
            ASK
          </span>
          <span className="ml-auto font-mono" style={{ color: theme.text.muted }}>
            Qty
          </span>
        </div>
      </div>

      {noData ? (
        <div className="flex-1 flex items-center justify-center">
          <span className="font-mono" style={{ color: theme.text.muted }}>
            Waiting for depth…
          </span>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-hidden grid grid-cols-2">
          <div
            className="overflow-y-auto border-r min-h-0"
            style={{ borderColor: theme.border }}
          >
            {bids.map(([price, qty]) => {
              const rk = `b-${price}`;
              return (
                <Row
                  key={rk}
                  price={price}
                  qty={qty}
                  maxQty={maxQty}
                  side="bid"
                  flash={flashes.get(rk)}
                />
              );
            })}
          </div>
          <div className="overflow-y-auto min-h-0">
            {asks.map(([price, qty]) => {
              const rk = `a-${price}`;
              return (
                <Row
                  key={rk}
                  price={price}
                  qty={qty}
                  maxQty={maxQty}
                  side="ask"
                  flash={flashes.get(rk)}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export const OrderBook = memo(OrderBookInner);
