import { memo, useMemo } from 'react';
import { useMarketStore } from '../store/marketStore';
import { theme } from '../theme';
import { useOrderBookFlash, type BookFlashDir } from '../hooks/useOrderBookFlash';
import { OrderDepthChart } from './OrderDepthChart';

const MAX_LEVELS = 10;

function flashClass(side: 'bid' | 'ask', dir: BookFlashDir | undefined): string {
  if (!dir) return '';
  if (side === 'bid') return dir === 'up' ? 'ob-flash-bid-up' : 'ob-flash-bid-down';
  return dir === 'up' ? 'ob-flash-ask-up' : 'ob-flash-ask-down';
}

const BidRow = memo(function BidRow({
  price,
  qty,
  maxQty,
  flash,
}: {
  price: number;
  qty: number;
  maxQty: number;
  flash: BookFlashDir | undefined;
}) {
  const color  = theme.trade.bid;
  const barPct = (qty / maxQty) * 100;
  const fc     = flashClass('bid', flash);

  return (
    <div
      className={`relative flex items-center justify-between gap-2 px-2.5 min-h-[22px] py-0.5 ${fc}`}
    >
      <span
        className="absolute inset-y-0 right-0 rounded-sm"
        style={{
          width: `${barPct}%`,
          backgroundColor: color,
          opacity: 0.12,
        }}
      />
      <span
        className="relative z-[1] text-[11px] font-mono tabular-nums min-w-[3.5rem]"
        style={{ color: theme.text.muted }}
      >
        {qty.toLocaleString()}
      </span>
      <span
        className="relative z-[1] text-[11px] font-mono tabular-nums font-semibold text-right min-w-[4.25rem]"
        style={{ color }}
      >
        {price.toFixed(2)}
      </span>
    </div>
  );
});

const AskRow = memo(function AskRow({
  price,
  qty,
  maxQty,
  flash,
}: {
  price: number;
  qty: number;
  maxQty: number;
  flash: BookFlashDir | undefined;
}) {
  const color  = theme.trade.ask;
  const barPct = (qty / maxQty) * 100;
  const fc     = flashClass('ask', flash);

  return (
    <div
      className={`relative flex items-center justify-between gap-2 px-2.5 min-h-[22px] py-0.5 ${fc}`}
    >
      <span
        className="absolute inset-y-0 left-0 rounded-sm"
        style={{
          width: `${barPct}%`,
          backgroundColor: color,
          opacity: 0.12,
        }}
      />
      <span
        className="relative z-[1] text-[11px] font-mono tabular-nums font-semibold min-w-[4.25rem]"
        style={{ color }}
      >
        {price.toFixed(2)}
      </span>
      <span
        className="relative z-[1] text-[11px] font-mono tabular-nums text-right min-w-[3.5rem]"
        style={{ color: theme.text.muted }}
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

  const { asks, bids, maxQty, noData } = useMemo(() => {
    const a = depth
      ? [...depth.asks].sort((x, y) => x[0] - y[0]).slice(0, MAX_LEVELS)
      : [];
    const b = depth
      ? [...depth.bids].sort((x, y) => y[0] - x[0]).slice(0, MAX_LEVELS)
      : [];
    const mq = Math.max(...a.map(([, q]) => q), ...b.map(([, q]) => q), 1);
    return { asks: a, bids: b, maxQty: mq, noData: !depth };
  }, [depth]);

  const symbol = import.meta.env.VITE_SYMBOL ?? 'SYNTH';

  return (
    <div
      className="flex flex-col h-full min-h-0 overflow-hidden"
      style={{ backgroundColor: theme.bg.secondary }}
    >
      <div
        className="flex shrink-0 items-center justify-between border-b px-2 py-2 sm:px-3 sm:py-2.5"
        style={{ borderColor: theme.border }}
      >
        <span
          className="font-ui text-[10px] font-semibold uppercase tracking-wide sm:text-[11px]"
          style={{ color: theme.text.secondary }}
        >
          Order book
        </span>
        <span
          className="rounded px-1.5 py-px font-mono text-[9px] tabular-nums sm:px-2 sm:py-0.5 sm:text-[10px]"
          style={{
            color:      theme.text.muted,
            backgroundColor: theme.bg.tertiary,
            border:     `1px solid ${theme.border}`,
          }}
        >
          {symbol}/USD
        </span>
      </div>

      {/* Mobile (< xl): bid/ask ladder first, depth curves below. Desktop: depth on top (Binance-style desktop). */}
      <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
        <div className="order-1 flex min-h-0 flex-1 flex-col overflow-hidden xl:order-2">
          <div
            className="grid grid-cols-2 shrink-0 border-b"
            style={{ borderColor: theme.border, backgroundColor: theme.bg.tertiary }}
          >
            <div
              className="flex flex-col gap-1 px-2.5 py-2 border-r"
              style={{ borderColor: theme.border }}
            >
              <div className="flex items-center gap-1.5">
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: theme.trade.bid }}
                />
                <span className="text-[10px] font-semibold font-mono uppercase tracking-wider" style={{ color: theme.trade.bid }}>
                  Bids
                </span>
              </div>
              <div className="flex justify-between text-[9px] font-mono tracking-wide" style={{ color: theme.text.muted }}>
                <span>Size</span>
                <span>Price</span>
              </div>
            </div>
            <div className="flex flex-col gap-1 px-2.5 py-2">
              <div className="flex items-center gap-1.5">
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: theme.trade.ask }}
                />
                <span className="text-[10px] font-semibold font-mono uppercase tracking-wider" style={{ color: theme.trade.ask }}>
                  Asks
                </span>
              </div>
              <div className="flex justify-between text-[9px] font-mono tracking-wide" style={{ color: theme.text.muted }}>
                <span>Price</span>
                <span>Size</span>
              </div>
            </div>
          </div>

          {noData ? (
            <div className="flex min-h-[80px] flex-1 items-center justify-center px-4">
              <p className="text-center text-[11px] font-mono leading-relaxed" style={{ color: theme.text.muted }}>
                Waiting for depth…
              </p>
            </div>
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-2">
              <div
                className="min-h-0 overflow-y-auto border-r"
                style={{ borderColor: theme.border }}
              >
                {bids.map(([price, qty]) => {
                  const rk = `b-${price}`;
                  return (
                    <BidRow
                      key={rk}
                      price={price}
                      qty={qty}
                      maxQty={maxQty}
                      flash={flashes.get(rk)}
                    />
                  );
                })}
              </div>
              <div className="min-h-0 overflow-y-auto">
                {asks.map(([price, qty]) => {
                  const rk = `a-${price}`;
                  return (
                    <AskRow
                      key={rk}
                      price={price}
                      qty={qty}
                      maxQty={maxQty}
                      flash={flashes.get(rk)}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="order-2 shrink-0 xl:order-1">
          <OrderDepthChart
            bids={bids}
            asks={asks}
            lastPrice={lastTrade?.price ?? null}
            className="border-t border-b-0 xl:border-t-0 xl:border-b"
          />
        </div>
      </div>
    </div>
  );
}

export const OrderBook = memo(OrderBookInner);
