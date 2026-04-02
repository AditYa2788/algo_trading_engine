/**
 * Creates and manages the TradingView chart instance and all its series.
 *
 * To add a new indicator series (e.g. moving average, VWAP, RSI pane):
 *  1. Add the series inside the useEffect below using chart.addSeries(...).
 *  2. Add a matching ref above (e.g. maSeriesRef).
 *  3. Include the ref in the return object.
 *  4. Overlay line series (indicators) are added/removed dynamically from
 *     CandlestickChart via chart.addSeries(LineSeries) — not created here.
 *
 * Volume is overlaid in the bottom band of the same pane (same pattern as
 * Binance/TradingView): main series + separate overlay price scale with
 * complementary scaleMargins so both stacks align.
 */

import { useEffect, useRef, type RefObject } from 'react';
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
} from 'lightweight-charts';
import { theme } from '../theme';
import { chartLog } from '../utils/logger';
import { BULL_VOL } from '../utils/chartAggregation';

/** Bottom fraction of the pane for volume bars; main + volume margins must sum consistently. */
const VOL_STRIP_RATIO = 0.24;

export type ChartRefs = {
  chartRef:     React.RefObject<IChartApi | null>;
  seriesRef:    React.RefObject<ISeriesApi<'Candlestick'> | null>;
  volSeriesRef: React.RefObject<ISeriesApi<'Histogram'> | null>;
};

export function useChartInit(containerRef: RefObject<HTMLDivElement | null>): ChartRefs {
  const chartRef     = useRef<IChartApi | null>(null);
  const seriesRef    = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  useEffect(() => {
    if (!containerRef.current) return;

    chartLog.info('Initialising chart…');

    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: {
        background:  { color: theme.bg.secondary },
        textColor:   theme.text.secondary,
        fontFamily:  "'JetBrains Mono', 'Fira Code', 'Cascadia Code', monospace",
        fontSize:    11,
       attributionLogo: false,
      },
      grid: {
        vertLines: { color: theme.chart.grid },
        horzLines: { color: theme.chart.grid },
      },
      crosshair: {
        mode:     CrosshairMode.Normal,
        vertLine: { color: theme.chart.crosshair, labelBackgroundColor: theme.bg.tertiary },
        horzLine: { color: theme.chart.crosshair, labelBackgroundColor: theme.bg.tertiary },
      },
      timeScale: {
        borderColor:    theme.border,
        timeVisible:    true,
        secondsVisible: true,
      },
      // Main (OHLC) scale: leave the bottom strip empty so volume draws there only.
      rightPriceScale: {
        borderColor: theme.border,
        scaleMargins: {
          top:    0.05,
          bottom: VOL_STRIP_RATIO,
        },
      },
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor:         theme.chart.bull,
      downColor:       theme.chart.bear,
      borderUpColor:   theme.chart.bull,
      borderDownColor: theme.chart.bear,
      wickUpColor:     theme.chart.wickBull,
      wickDownColor:   theme.chart.wickBear,
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat:  { type: 'volume' },
      priceScaleId: 'volume',
      color:        BULL_VOL,
      base:         0,
    });

    chart.priceScale('volume').applyOptions({
      scaleMargins: {
        top:    1 - VOL_STRIP_RATIO,
        bottom: 0,
      },
      // No extra vertical rule between price and volume (typical exchange UI).
      borderVisible: false,
    });

    chartRef.current     = chart;
    seriesRef.current    = series;
    volSeriesRef.current = volSeries;
    chartLog.info('Chart created ✓');

    return () => {
      chart.remove();
      chartRef.current     = null;
      seriesRef.current    = null;
      volSeriesRef.current = null;
      chartLog.info('Chart destroyed');
    };
  // containerRef is stable (created with useRef in the parent) — no dep needed
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { chartRef, seriesRef, volSeriesRef };
}
