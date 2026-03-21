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
import { useMarket } from '../context/MarketContext';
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
  const { lastTrade, historyTrades } = useMarket();
  const [intervalSec, setIntervalSec] = useState<1 | 5>(1);
  const candle = useCandleAggregator(lastTrade, intervalSec);

  const containerRef   = useRef<HTMLDivElement>(null);
  const chartRef       = useRef<IChartApi | null>(null);
  const seriesRef      = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const updateCountRef = useRef(0);
  // Keep latest candle in a ref so we can re-apply it after seeding history
  const candleRef      = useRef(candle);
  useEffect(() => { candleRef.current = candle; }, [candle]);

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

  // ── Seed chart whenever history arrives OR interval changes ──────────────
  // Both triggers use the same logic: re-aggregate from raw history and call
  // setData() so the entire visible range is populated, then re-apply any
  // in-progress live candle so there's no gap.
  useEffect(() => {
    if (!seriesRef.current || !historyTrades) return;

    const candles = aggregateToCandles(historyTrades, intervalSec);
    seriesRef.current.setData(candles as CandlestickData<UTCTimestamp>[]);
    updateCountRef.current = candles.length;
    chartLog.info(`Seeded ${candles.length} historical candles (${intervalSec}s interval)`);

    // Re-apply the live in-progress candle so the chart is current to now
    if (candleRef.current) {
      try {
        seriesRef.current.update(candleRef.current as CandlestickData<UTCTimestamp>);
      } catch {
        // candle may be older than last history candle on first load — ignore
      }
    }
  }, [historyTrades, intervalSec]);

  // ── Push live candle tick to series ─────────────────────────────────────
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

  const hasData = !!historyTrades || !!candle;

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
        {historyTrades && (
          <span className="ml-auto text-xs font-mono" style={{ color: theme.text.muted }}>
            {historyTrades.length} trades loaded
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
