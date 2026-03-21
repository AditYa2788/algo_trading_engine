import { useEffect, useRef } from 'react';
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

function NoDataOverlay() {
  const testMode = import.meta.env.VITE_TEST_MODE === 'true'
    || new URLSearchParams(window.location.search).has('test');

  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 pointer-events-none select-none">
      <span className="text-5xl" style={{ opacity: 0.15 }}>📈</span>
      <p className="text-sm font-mono" style={{ color: theme.text.secondary }}>
        Waiting for market data…
      </p>
      {!testMode && (
        <p className="text-xs font-mono" style={{ color: theme.text.muted }}>
          Backend not sending trades? Try{' '}
          <span style={{ color: theme.accent }}>?test</span>{' '}
          mode to verify the chart works.
        </p>
      )}
    </div>
  );
}

export function CandlestickChart() {
  const { lastTrade } = useMarket();
  const candle = useCandleAggregator(lastTrade);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef     = useRef<IChartApi | null>(null);
  const seriesRef    = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const updateCountRef = useRef(0);

  // Initialise chart once on mount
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
        vertLine: {
          color: theme.chart.crosshair,
          labelBackgroundColor: theme.bg.tertiary,
        },
        horzLine: {
          color: theme.chart.crosshair,
          labelBackgroundColor: theme.bg.tertiary,
        },
      },
      timeScale: {
        borderColor: theme.border,
        timeVisible: true,
        secondsVisible: true,
      },
      rightPriceScale: {
        borderColor: theme.border,
      },
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor:        theme.chart.bull,
      downColor:      theme.chart.bear,
      borderUpColor:  theme.chart.bull,
      borderDownColor:theme.chart.bear,
      wickUpColor:    theme.chart.wickBull,
      wickDownColor:  theme.chart.wickBear,
    });

    chartRef.current  = chart;
    seriesRef.current = series;
    chartLog.info('Chart and CandlestickSeries created ✓');

    return () => {
      chartLog.info(`Chart destroyed. Total series updates: ${updateCountRef.current}`);
      chart.remove();
      chartRef.current  = null;
      seriesRef.current = null;
    };
  }, []);

  // Push live candle to series on every trade tick
  useEffect(() => {
    if (!seriesRef.current || !candle) return;

    try {
      seriesRef.current.update(candle as CandlestickData<UTCTimestamp>);
      updateCountRef.current += 1;
      chartLog.debug(
        `series.update #${updateCountRef.current}`,
        `O=${candle.open} H=${candle.high} L=${candle.low} C=${candle.close}`,
        `t=${candle.time}`,
      );
    } catch (err) {
      chartLog.error('series.update failed', err, candle);
    }
  }, [candle]);

  return (
    <div
      ref={containerRef}
      style={{ width: '100%', height: '100%', position: 'relative' }}
    >
      {!candle && <NoDataOverlay />}
    </div>
  );
}
