import { useEffect, useRef, useState } from 'react';
import {
  createChart,
  CandlestickSeries,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type CandlestickData,
} from 'lightweight-charts';
import { theme } from '../theme';
import { useMarketStore } from '../store/marketStore';
import { useCandleAggregator } from '../hooks/useCandleAggregator';
import { chartLog } from '../utils/logger';
import type { HistoryTradeEntry } from '../types/market';

const INTERVALS: { label: string; value: 1 | 5 }[] = [
  { label: '1s', value: 1 },
  { label: '5s', value: 5 },
];

/**
 * Aggregate raw trade entries (oldest → newest) into OHLCV candles for the
 * given interval. This mirrors the same bucketing logic in useCandleAggregator
 * so historical and live candles align perfectly on the time scale.
 */
function aggregateToCandles(
  trades: HistoryTradeEntry[],
  intervalSec: number,
): CandlestickData<UTCTimestamp>[] {
  const buckets = new Map<number, CandlestickData<UTCTimestamp>>();

  for (const trade of trades) {
    const t = (Math.floor(trade.ts / intervalSec) * intervalSec) as UTCTimestamp;
    const b = buckets.get(t);
    if (!b) {
      buckets.set(t, { time: t, open: trade.price, high: trade.price, low: trade.price, close: trade.price });
    } else {
      b.high  = Math.max(b.high, trade.price);
      b.low   = Math.min(b.low,  trade.price);
      b.close = trade.price;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => (a.time as number) - (b.time as number));
}

function NoDataOverlay() {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 pointer-events-none select-none">
      <span className="text-5xl" style={{ opacity: 0.15 }}>📈</span>
      <p className="text-sm font-mono" style={{ color: theme.text.secondary }}>
        Waiting for market data…
      </p>
    </div>
  );
}

export function CandlestickChart() {
  // Selective subscriptions — only re-renders when these two slices change
  const lastTrade     = useMarketStore((s) => s.lastTrade);
  const historyTrades = useMarketStore((s) => s.historyTrades);
  const [intervalSec, setIntervalSec] = useState<1 | 5>(1);
  const [totalTrades, setTotalTrades] = useState(0);
  const candle = useCandleAggregator(lastTrade, intervalSec);

  const containerRef   = useRef<HTMLDivElement>(null);
  const chartRef       = useRef<IChartApi | null>(null);
  const seriesRef      = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const updateCountRef = useRef(0);
  // Keep latest candle in a ref so we can re-apply it after seeding history
  const candleRef      = useRef(candle);
  useEffect(() => { candleRef.current = candle; }, [candle]);

  // Persistent buffer of ALL raw trades: initial history + every live tick.
  // This is the single source of truth for re-aggregation on interval switches.
  const allTradesRef = useRef<HistoryTradeEntry[]>([]);

  // ── Initialise chart once ────────────────────────────────────────────────
  useEffect(() => {
    if (!containerRef.current) return;

    chartLog.info('Initialising chart…');

    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: {
        background: { color: theme.bg.secondary },
        textColor: theme.text.secondary,
        fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: theme.chart.grid },
        horzLines: { color: theme.chart.grid },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: theme.chart.crosshair, labelBackgroundColor: theme.bg.tertiary },
        horzLine: { color: theme.chart.crosshair, labelBackgroundColor: theme.bg.tertiary },
      },
      timeScale: {
        borderColor: theme.border,
        timeVisible: true,
        secondsVisible: true,
      },
      rightPriceScale: { borderColor: theme.border },
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor:         theme.chart.bull,
      downColor:       theme.chart.bear,
      borderUpColor:   theme.chart.bull,
      borderDownColor: theme.chart.bear,
      wickUpColor:     theme.chart.wickBull,
      wickDownColor:   theme.chart.wickBear,
    });

    chartRef.current  = chart;
    seriesRef.current = series;
    chartLog.info('Chart created ✓');

    return () => {
      chart.remove();
      chartRef.current  = null;
      seriesRef.current = null;
    };
  }, []);

  // ── Effect 1: Seed the trade buffer when the HISTORY frame arrives ───────
  // Must be defined before Effect 3 so allTradesRef is populated first when
  // both fire in the same render (React runs effects in definition order).
  useEffect(() => {
    if (!historyTrades) return;
    allTradesRef.current = [...historyTrades];
    setTotalTrades(historyTrades.length);
    chartLog.info(`Trade buffer seeded with ${historyTrades.length} historical trades`);
  }, [historyTrades]);

  // ── Effect 2: Append every live trade to the persistent buffer ───────────
  // This keeps allTradesRef up-to-date so interval switches always include
  // every trade seen since the page loaded, not just the initial history.
  useEffect(() => {
    if (!lastTrade) return;
    allTradesRef.current.push({
      price:  lastTrade.price,
      volume: lastTrade.volume,
      ts:     Date.now() / 1000,
    });
    setTotalTrades(allTradesRef.current.length);
  }, [lastTrade]);

  // ── Effect 3: Re-aggregate from the full buffer and repaint the chart ────
  // Fires when history first arrives (so the chart populates on connect) AND
  // when the interval selector changes (so ALL accumulated trades are used,
  // not just the frozen initial snapshot).
  useEffect(() => {
    if (!seriesRef.current || allTradesRef.current.length === 0) return;

    const candles = aggregateToCandles(allTradesRef.current, intervalSec);
    seriesRef.current.setData(candles as CandlestickData<UTCTimestamp>[]);
    updateCountRef.current = candles.length;
    chartLog.info(
      `Redrawn: ${candles.length} candles (${intervalSec}s) ` +
      `from ${allTradesRef.current.length} total trades`,
    );

    // Re-apply the in-progress live candle so there is no gap between the
    // seeded history and the current tick.
    if (candleRef.current) {
      try {
        seriesRef.current.update(candleRef.current as CandlestickData<UTCTimestamp>);
      } catch {
        // candle timestamp may predate the last seeded candle — safe to ignore
      }
    }
  }, [historyTrades, intervalSec]);

  // ── Effect 4: Push each live candle tick to the chart series ─────────────
  useEffect(() => {
    if (!seriesRef.current || !candle) return;
    try {
      seriesRef.current.update(candle as CandlestickData<UTCTimestamp>);
      updateCountRef.current += 1;
      chartLog.debug(
        `update #${updateCountRef.current}`,
        `O=${candle.open} H=${candle.high} L=${candle.low} C=${candle.close}`,
      );
    } catch (err) {
      chartLog.error('series.update failed', err, candle);
    }
  }, [candle]);

  const hasData = totalTrades > 0 || !!candle;

  return (
    <div className="flex flex-col w-full h-full">

      {/* Toolbar */}
      <div
        className="flex items-center gap-1 px-3 py-1.5 shrink-0 border-b"
        style={{ backgroundColor: theme.bg.secondary, borderColor: theme.border }}
      >
        <span className="text-xs font-mono mr-2" style={{ color: theme.text.muted }}>
          Interval
        </span>
        {INTERVALS.map(({ label, value }) => {
          const active = intervalSec === value;
          return (
            <button
              key={value}
              onClick={() => setIntervalSec(value)}
              className="text-xs font-mono px-2 py-0.5 rounded transition-colors"
              style={{
                backgroundColor: active ? theme.accent : theme.bg.tertiary,
                color:           active ? theme.bg.primary : theme.text.secondary,
                border:          `1px solid ${active ? theme.accent : theme.border}`,
                cursor:          'pointer',
              }}
            >
              {label}
            </button>
          );
        })}
        {totalTrades > 0 && (
          <span className="ml-auto text-xs font-mono" style={{ color: theme.text.muted }}>
            {totalTrades} trades
          </span>
        )}
      </div>

      {/* Chart canvas */}
      <div ref={containerRef} className="flex-1 relative">
        {!hasData && <NoDataOverlay />}
      </div>

    </div>
  );
}
