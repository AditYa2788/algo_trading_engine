import { memo, useEffect, useRef, useState } from 'react';
import type { CandlestickData, HistogramData, UTCTimestamp } from 'lightweight-charts';
import { theme } from '../theme';
import { useMarketStore } from '../store/marketStore';
import { useCandleAggregator } from '../hooks/useCandleAggregator';
import { useChartInit } from '../hooks/useChartInit';
import { aggregateToCandles } from '../utils/chartAggregation';
import { chartLog } from '../utils/logger';
import type { HistoryTradeEntry } from '../types/market';

const INTERVALS: { label: string; value: 1 | 5 }[] = [
  { label: '1s', value: 1 },
  { label: '5s', value: 5 },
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

function CandlestickChartInner() {
  const lastTrade     = useMarketStore((s) => s.lastTrade);
  const historyTrades = useMarketStore((s) => s.historyTrades);
  const [intervalSec, setIntervalSec] = useState<1 | 5>(1);
  const [totalTrades, setTotalTrades] = useState(0);

  const { candle, volumeBar } = useCandleAggregator(lastTrade, intervalSec);

  // containerRef is passed to useChartInit which owns the chart lifecycle
  const containerRef = useRef<HTMLDivElement>(null);
  const { seriesRef, volSeriesRef } = useChartInit(containerRef);

  // Shadow refs so effects can read the latest values without becoming
  // stale closures (avoids re-running Effect 3 on every candle tick)
  const candleRef    = useRef(candle);
  const volumeBarRef = useRef(volumeBar);
  useEffect(() => { candleRef.current    = candle;    }, [candle]);
  useEffect(() => { volumeBarRef.current = volumeBar; }, [volumeBar]);

  // Persistent buffer of ALL raw trades (history seed + every live tick).
  // Single source of truth for interval-switch re-aggregation.
  const allTradesRef = useRef<HistoryTradeEntry[]>([]);

  // ── Effect 1: Seed the trade buffer when the HISTORY frame arrives ───────
  // Must be defined before Effect 3 — React runs effects in definition order,
  // and Effect 3 reads allTradesRef which Effect 1 populates.
  useEffect(() => {
    if (!historyTrades) return;
    allTradesRef.current = [...historyTrades];
    setTotalTrades(historyTrades.length);
    chartLog.info(`Trade buffer seeded with ${historyTrades.length} historical trades`);
  }, [historyTrades]);

  // ── Effect 2: Append every live trade to the persistent buffer ───────────
  useEffect(() => {
    if (!lastTrade) return;
    allTradesRef.current.push({
      price:  lastTrade.price,
      volume: lastTrade.volume,
      ts:     lastTrade.ts ?? Date.now() / 1000,
    });
    setTotalTrades(allTradesRef.current.length);
  }, [lastTrade]);

  // ── Effect 3: Re-aggregate and repaint all series ─────────────────────────
  // Fires on first history arrival and whenever the interval selector changes.
  // To add a new indicator: call your aggregation function here and call
  // setData on its series ref (add that ref via useChartInit).
  useEffect(() => {
    if (!seriesRef.current || !volSeriesRef.current || allTradesRef.current.length === 0) return;

    const { candles, volumes } = aggregateToCandles(allTradesRef.current, intervalSec);
    seriesRef.current.setData(candles);
    volSeriesRef.current.setData(volumes);
    chartLog.info(
      `Redrawn: ${candles.length} candles (${intervalSec}s) from ${allTradesRef.current.length} trades`,
    );

    // Re-apply the in-progress live candle so there is no gap at the right edge
    if (candleRef.current) {
      try { seriesRef.current.update(candleRef.current); } catch { /* timestamp behind last seeded candle */ }
    }
    if (volumeBarRef.current) {
      try { volSeriesRef.current.update(volumeBarRef.current as HistogramData<UTCTimestamp>); } catch { /* same */ }
    }
  }, [historyTrades, intervalSec, seriesRef, volSeriesRef]);

  // ── Effect 4: Push each live candle + volume tick ─────────────────────────
  // To add a new live-updating series: call update on its ref here.
  useEffect(() => {
    if (!seriesRef.current || !volSeriesRef.current || !candle || !volumeBar) return;
    try {
      seriesRef.current.update(candle as CandlestickData<UTCTimestamp>);
      volSeriesRef.current.update(volumeBar as HistogramData<UTCTimestamp>);
      chartLog.debug(`tick  O=${candle.open} H=${candle.high} L=${candle.low} C=${candle.close} V=${volumeBar.value}`);
    } catch (err) {
      chartLog.error('series.update failed', err);
    }
  }, [candle, volumeBar, seriesRef, volSeriesRef]);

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

      {/* Chart canvas — useChartInit mounts the TradingView chart into this div */}
      <div ref={containerRef} className="flex-1 relative">
        {!hasData && <NoDataOverlay />}
      </div>

    </div>
  );
}

export const CandlestickChart = memo(CandlestickChartInner);
