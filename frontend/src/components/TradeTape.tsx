import { memo, useEffect, useRef, useState } from 'react';
import { useMarketStore } from '../store/marketStore';
import { theme } from '../theme';
import { getDisplayTimeZone } from '../utils/envEndpoints';
import type { HistoryTradeEntry, TradeEvent, TradeTakerSide } from '../types/market';

/** Max rows in DOM + state — tape is visual only; keeps ~80/s TRADE from melting the UI. */
const TAPE_DISPLAY_MAX = 80;

export type TapeRow = {
  id: string;
  ts: number;
  /** Precomputed once per row — avoids Date/Intl on every list render. */
  timeLabel: string;
  price: number;
  volume: number;
  side: TradeTakerSide | 'unknown';
};

function normalizeSide(t: Pick<TradeEvent, 'taker_side'>): TradeTakerSide | 'unknown' {
  if (t.taker_side === 'BUY' || t.taker_side === 'SELL') return t.taker_side;
  return 'unknown';
}

/** Wall-clock time in the browser locale; optional `VITE_DISPLAY_TIMEZONE` like OpenOrders. */
function formatTapeTime(ts: number): string {
  const d = new Date(ts * 1000);
  const tz = getDisplayTimeZone();
  const opts: Intl.DateTimeFormatOptions = {
    hour12: false,
    hour:   '2-digit',
    minute: '2-digit',
    second: '2-digit',
  };
  if (tz) opts.timeZone = tz;
  const main = d.toLocaleTimeString(undefined, opts);
  const frac = ts % 1;
  if (frac < 1e-6) return main;
  const ms = Math.round(frac * 1000);
  return `${main}.${String(ms).padStart(3, '0')}`;
}

function rowColor(side: TapeRow['side']): string {
  if (side === 'BUY') return theme.chart.bull;
  if (side === 'SELL') return theme.chart.bear;
  return theme.text.secondary;
}

function historyToRows(trades: HistoryTradeEntry[]): TapeRow[] {
  const tail = trades.slice(-TAPE_DISPLAY_MAX);
  return tail.reverse().map((t, i) => ({
    id:        `h-${t.ts}-${i}`,
    ts:        t.ts,
    timeLabel: formatTapeTime(t.ts),
    price:     t.price,
    volume:    t.volume,
    side:
      t.taker_side === 'BUY' || t.taker_side === 'SELL'
        ? t.taker_side
        : 'unknown',
  }));
}

function makeLiveRow(
  trade: TradeEvent,
  ts: number,
  seq: number,
): TapeRow {
  return {
    id:        `${ts}-${seq}`,
    ts,
    timeLabel: formatTapeTime(ts),
    price:     trade.price,
    volume:    trade.volume,
    side:      normalizeSide(trade),
  };
}

const TapeRowItem = memo(function TapeRowItem({
  row,
  compact,
}: {
  row: TapeRow;
  compact: boolean;
}) {
  const cell = compact ? 'px-1.5 py-px leading-tight' : 'px-1.5 py-px leading-tight';
  return (
    <div
      className={`flex border-b tabular-nums ${cell}`}
      style={{ borderColor: `${theme.border}66`, color: rowColor(row.side) }}
    >
      <span className="w-[32%] truncate" style={{ color: theme.text.muted }}>
        {row.timeLabel}
      </span>
      <span className="w-[34%] text-right font-medium">{row.price.toFixed(2)}</span>
      <span className="w-[34%] text-right">{row.volume}</span>
    </div>
  );
});

type TradeTapeProps = {
  /** Tighter typography and header — sidebar strip. */
  compact?: boolean;
};

export const TradeTape = memo(function TradeTape({ compact = false }: TradeTapeProps) {
  const [rows, setRows] = useState<TapeRow[]>([]);
  const seqRef = useRef(0);
  const historySeededRef = useRef(false);

  useEffect(() => {
    const unsubHist = useMarketStore.subscribe(
      (s) => s.historyTrades,
      (trades) => {
        if (!trades || trades.length === 0 || historySeededRef.current) return;
        historySeededRef.current = true;
        setRows((prev) => {
          if (prev.length > 0) return prev;
          return historyToRows(trades);
        });
      },
      { fireImmediately: true },
    );
    return unsubHist;
  }, []);

  useEffect(() => {
    const pending: TapeRow[] = [];
    let rafId = 0;

    const flush = () => {
      rafId = 0;
      if (pending.length === 0) return;
      const batch = pending.splice(0, pending.length);
      batch.reverse();
      setRows((prev) => {
        const next = [...batch, ...prev];
        return next.length > TAPE_DISPLAY_MAX ? next.slice(0, TAPE_DISPLAY_MAX) : next;
      });
    };

    const schedule = () => {
      if (rafId !== 0) return;
      rafId = requestAnimationFrame(flush);
    };

    const unsub = useMarketStore.subscribe(
      (s) => s.lastTrade,
      (trade) => {
        if (!trade) return;
        seqRef.current += 1;
        const ts = trade.ts ?? Date.now() / 1000;
        pending.push(makeLiveRow(trade, ts, seqRef.current));
        schedule();
      },
    );

    return () => {
      if (rafId !== 0) cancelAnimationFrame(rafId);
      pending.length = 0;
      unsub();
    };
  }, []);

  const tBody = compact ? 'text-[0.625rem]' : 'text-[0.625rem] sm:text-[0.6875rem]';
  const tHead = compact ? 'text-[0.625rem] px-1.5 py-0.5' : 'text-[0.625rem] px-1.5 py-0.5';
  const tTitle = compact ? 'px-2 py-0.5 text-[0.625rem]' : 'px-2 py-1 text-[0.625rem]';

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" style={{ backgroundColor: theme.bg.secondary }}>
      <div
        className={`flex shrink-0 items-center justify-center border-b text-center font-mono font-semibold uppercase tracking-wide ${tTitle}`}
        style={{ borderColor: theme.border, color: theme.text.muted }}
      >
        Recent trades
      </div>
      <div className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden font-mono ${tBody}`}>
        <div
          className={`sticky top-0 z-[1] flex border-b tabular-nums ${tHead}`}
          style={{
            backgroundColor: theme.bg.tertiary,
            borderColor:     theme.border,
            color:           theme.text.muted,
          }}
        >
          <span className="w-[32%]">Time</span>
          <span className="w-[34%] text-right">Price</span>
          <span className="w-[34%] text-right">Size</span>
        </div>
        {rows.length === 0 ? (
          <p
            className={`px-1.5 py-2 text-center text-[0.625rem]`}
            style={{ color: theme.text.muted }}
          >
            Waiting for trades…
          </p>
        ) : (
          rows.map((r) => <TapeRowItem key={r.id} row={r} compact={compact} />)
        )}
      </div>
    </div>
  );
});
