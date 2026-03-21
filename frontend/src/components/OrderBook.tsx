import { useMarketStore } from '../store/marketStore';
import { theme } from '../theme';

const MAX_LEVELS = 10;

// One row in either the bid or ask column
function Row({
  price,
  qty,
  maxQty,
  side,
}: {
  price: number;
  qty: number;
  maxQty: number;
  side: 'bid' | 'ask';
}) {
  const color  = side === 'bid' ? theme.chart.bull : theme.chart.bear;
  const barPct = (qty / maxQty) * 100;

  return (
    <div className="relative flex items-center px-2 py-px" style={{ minHeight: '19px' }}>
      {/* depth bar — bids grow from right, asks from left */}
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
}

export function OrderBook() {
  // Selective subscriptions — only re-renders when depth or lastTrade change
  const depth     = useMarketStore((s) => s.depth);
  const lastTrade = useMarketStore((s) => s.lastTrade);

  const asks = depth
    ? [...depth.asks].sort((a, b) => a[0] - b[0]).slice(0, MAX_LEVELS)
    : [];
  const bids = depth
    ? [...depth.bids].sort((a, b) => b[0] - a[0]).slice(0, MAX_LEVELS)
    : [];

  const maxQty = Math.max(
    ...asks.map(([, q]) => q),
    ...bids.map(([, q]) => q),
    1,
  );

  const spread =
    asks.length && bids.length ? asks[0][0] - bids[0][0] : null;
  const spreadPct =
    spread !== null && bids.length
      ? ((spread / bids[0][0]) * 100).toFixed(3)
      : null;

  const noData = !depth;

  return (
    <div
      className="flex flex-col h-full overflow-hidden text-xs"
      style={{ backgroundColor: theme.bg.secondary }}
    >

      {/* ── Header ── */}
      <div
        className="flex items-center justify-between px-3 py-2 shrink-0 border-b"
        style={{ borderColor: theme.border }}
      >
        <span
          className="font-mono font-semibold tracking-wider uppercase"
          style={{ color: theme.text.secondary }}
        >
          Order Book
        </span>
        <span className="font-mono" style={{ color: theme.text.muted }}>
          SYNTH/USD
        </span>
      </div>

      {/* ── Mid-price + spread ── */}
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
          <span className="font-mono" style={{ color: theme.text.muted }}>
            spread&nbsp;{spreadPct}%
          </span>
        )}
      </div>

      {/* ── Column headers ── */}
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
            style={{ backgroundColor: theme.chart.bull }}
          />
          <span className="font-mono font-semibold" style={{ color: theme.chart.bull }}>
            BUY
          </span>
          <span className="ml-auto font-mono" style={{ color: theme.text.muted }}>
            Qty
          </span>
        </div>
        <div className="flex items-center gap-1 px-2 py-1">
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: theme.chart.bear }}
          />
          <span className="font-mono font-semibold" style={{ color: theme.chart.bear }}>
            SELL
          </span>
          <span className="ml-auto font-mono" style={{ color: theme.text.muted }}>
            Qty
          </span>
        </div>
      </div>

      {/* ── Rows ── */}
      {noData ? (
        <div className="flex-1 flex items-center justify-center">
          <span className="font-mono" style={{ color: theme.text.muted }}>
            Waiting for depth…
          </span>
        </div>
      ) : (
        <div className="flex-1 overflow-hidden grid grid-cols-2">

          {/* Bids — left column */}
          <div
            className="overflow-hidden border-r"
            style={{ borderColor: theme.border }}
          >
            {bids.map(([price, qty]) => (
              <Row key={price} price={price} qty={qty} maxQty={maxQty} side="bid" />
            ))}
          </div>

          {/* Asks — right column */}
          <div className="overflow-hidden">
            {asks.map(([price, qty]) => (
              <Row key={price} price={price} qty={qty} maxQty={maxQty} side="ask" />
            ))}
          </div>

        </div>
      )}

    </div>
  );
}
