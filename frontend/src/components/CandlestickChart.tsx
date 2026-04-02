import { memo, useEffect, useRef, useState } from 'react';
import type { CandlestickData, HistogramData, LogicalRange, UTCTimestamp } from 'lightweight-charts';
import { theme } from '../theme';
import { useMarketStore } from '../store/marketStore';
import { useCandleAggregator } from '../hooks/useCandleAggregator';
import { useChartInit } from '../hooks/useChartInit';
import { useOhlcvHistory } from '../hooks/useOhlcvHistory';
import { chartLog } from '../utils/logger';
import type { ChartResolution } from '../types/market';

const INTERVALS: { label: string; value: ChartResolution }[] = [
  { label: '1s',  value: '1s'  },
  { label: '5s',  value: '5s'  },
  { label: '15s', value: '15s' },
  { label: '1m',  value: '1m'  },
  { label: '5m',  value: '5m'  },
  { label: '15m', value: '15m' },
  { label: '1h',  value: '1h'  },
];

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

function LoadingOverlay() {
  return (
    <div className="absolute inset-0 flex items-center justify-center pointer-events-none select-none">
      <p className="text-xs font-mono" style={{ color: theme.text.muted }}>
        Loading history…
      </p>
    </div>
  );
}

function CandlestickChartInner() {
  const lastTrade = useMarketStore((s) => s.lastTrade);
  const [resolution, setResolution] = useState<ChartResolution>('1s');

  // ── Historical base data (REST + WS buffer merge) ─────────────────────────
  const {
    candles, volumes, isReady, isFetchingOlder, canFetchOlder, fetchOlder,
  } = useOhlcvHistory(resolution);

  // ── Live in-progress candle (ticks on every WS TRADE) ────────────────────
  const { candle, volumeBar } = useCandleAggregator(lastTrade, resolution);

  const containerRef = useRef<HTMLDivElement>(null);
  const { chartRef, seriesRef, volSeriesRef } = useChartInit(containerRef);

  // Shadow refs so the setData effect doesn't re-run on every live tick
  const candleRef    = useRef(candle);
  const volumeBarRef = useRef(volumeBar);
  useEffect(() => { candleRef.current    = candle;    }, [candle]);
  useEffect(() => { volumeBarRef.current = volumeBar; }, [volumeBar]);

  // Debounce guard for fetchOlder — prevents firing multiple times while the
  // time scale is still animating to the left edge.
  const fetchOlderDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Latest bar count for visible-range heuristic (avoid effect churn on every tick).
  const candleCountRef = useRef(0);
  candleCountRef.current = candles.length;

  // ── Effect 1: Paint base candles when REST data is ready / pan-left prepend
  useEffect(() => {
    if (!isReady || !seriesRef.current || !volSeriesRef.current) return;

    seriesRef.current.setData(candles as CandlestickData<UTCTimestamp>[]);
    volSeriesRef.current.setData(volumes as HistogramData<UTCTimestamp>[]);
    chartLog.info(`setData: ${candles.length} candles (${resolution})`);

    // Re-apply the in-progress live candle so the right edge is never blank
    if (candleRef.current) {
      try { seriesRef.current.update(candleRef.current as CandlestickData<UTCTimestamp>); } catch { /* behind seeded edge */ }
    }
    if (volumeBarRef.current) {
      try { volSeriesRef.current.update(volumeBarRef.current as HistogramData<UTCTimestamp>); } catch { /* same */ }
    }
  // candles/volumes reference changes on ready + every pan-left prepend
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, candles, volumes, seriesRef, volSeriesRef]);

  // ── Effect 2: Push each live tick to the chart ────────────────────────────
  useEffect(() => {
    if (!isReady || !seriesRef.current || !volSeriesRef.current || !candle || !volumeBar) return;
    try {
      seriesRef.current.update(candle as CandlestickData<UTCTimestamp>);
      volSeriesRef.current.update(volumeBar as HistogramData<UTCTimestamp>);
      chartLog.debug(`tick C=${candle.close} V=${volumeBar.value}`);
    } catch (err) {
      chartLog.error('series.update failed', err);
    }
  }, [isReady, candle, volumeBar, seriesRef, volSeriesRef]);

  // ── Effect 3: Subscribe to time-scale scroll for pan-left fetch ───────────
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !isReady || !canFetchOlder) return;

    const handler = (range: LogicalRange | null) => {
      if (!range || range.from > 2) return; // not near left edge
      // Zooming out also drives `from` toward 0 (whole series visible). That must NOT
      // trigger pan-left fetch — setData + prepend corrupts the right edge until reload.
      const n = candleCountRef.current;
      const span = range.to - range.from;
      if (n > 8 && span >= n - 3) return;
      if (fetchOlderDebounceRef.current) return; // already scheduled
      fetchOlderDebounceRef.current = setTimeout(() => {
        fetchOlderDebounceRef.current = null;
        fetchOlder();
      }, 200);
    };

    chart.timeScale().subscribeVisibleLogicalRangeChange(handler);
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
      if (fetchOlderDebounceRef.current) {
        clearTimeout(fetchOlderDebounceRef.current);
        fetchOlderDebounceRef.current = null;
      }
    };
  }, [chartRef, isReady, canFetchOlder, fetchOlder]);

  const hasData = isReady && candles.length > 0;

  return (
    <div className="flex flex-col w-full h-full min-h-0">

      {/* Toolbar */}
      <div
        className="flex flex-wrap items-center gap-0.5 px-2 py-1 shrink-0 border-b sm:gap-1 sm:px-3 sm:py-1.5"
        style={{ backgroundColor: theme.bg.secondary, borderColor: theme.border }}
      >
        <span
          className="mr-1 font-mono text-[10px] sm:mr-2 sm:text-xs"
          style={{ color: theme.text.muted }}
        >
          Interval
        </span>
        {INTERVALS.map(({ label, value }) => {
          const active = resolution === value;
          return (
            <button
              key={value}
              onClick={() => setResolution(value)}
              className="rounded px-1.5 py-px font-mono text-[10px] transition-colors sm:px-2 sm:py-0.5 sm:text-xs"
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
        {isFetchingOlder && (
          <span className="ml-1 font-mono text-[10px] sm:ml-2 sm:text-xs" style={{ color: theme.text.muted }}>
            loading…
          </span>
        )}
        {hasData && (
          <span className="ml-auto hidden font-mono text-[10px] sm:inline sm:text-xs" style={{ color: theme.text.muted }}>
            {candles.length} candles
          </span>
        )}
      </div>

      {/* Chart canvas */}
      <div ref={containerRef} className="flex-1 relative min-h-0 min-w-0">
        {!isReady && <LoadingOverlay />}
        {isReady && !hasData && <NoDataOverlay />}
      </div>

    </div>
  );
}

export const CandlestickChart = memo(CandlestickChartInner);
