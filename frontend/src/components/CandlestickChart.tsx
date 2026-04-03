import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  CandlestickData,
  HistogramData,
  IPriceLine,
  LogicalRange,
  UTCTimestamp,
} from 'lightweight-charts';
import { LineSeries, LineStyle, type IChartApi, type ISeriesApi } from 'lightweight-charts';
import { theme } from '../theme';
import { useMarketStore } from '../store/marketStore';
import { useOrderStore, type MyOrder } from '../store/orderStore';
import { useCandleAggregator } from '../hooks/useCandleAggregator';
import { useChartInit } from '../hooks/useChartInit';
import { useOhlcvHistory } from '../hooks/useOhlcvHistory';
import { chartLog } from '../utils/logger';
import {
  type ActiveChartIndicator,
  catalogEntryForKind,
  clampIndicatorPeriod,
  computeOverlayLine,
  mergeIndicatorCandles,
  newIndicatorId,
  type IndicatorKind,
} from '../utils/chartIndicators';
import type { ChartResolution } from '../types/market';
import { ChartIndicatorsMenu } from './chart/ChartIndicatorsMenu';

/** Clock icon — compact interval control on small screens (Binance-style). */
function IntervalClockIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </svg>
  );
}

/** Pan-left /api/history: ignore spurious range events after a real request */
const OLDER_FETCH_COOLDOWN_MS = 2500;

const LINE_OVERLAY = {
  priceLineVisible:         false,
  lastValueVisible:         true,
  crosshairMarkerVisible:   true,
  lineWidth:                2 as const,
};

function syncIndicatorLineSeries(
  chart: IChartApi,
  map: Map<string, ISeriesApi<'Line'>>,
  active: ActiveChartIndicator[],
): void {
  const next = new Set(active.map((a) => a.id));
  for (const [id, api] of [...map.entries()]) {
    if (!next.has(id)) {
      chart.removeSeries(api);
      map.delete(id);
    }
  }
  for (const a of active) {
    const def = catalogEntryForKind(a.kind);
    if (!def) continue;
    const title = `${def.shortLabel} ${a.period}`;
    let api = map.get(a.id);
    if (!api) {
      api = chart.addSeries(LineSeries, {
        ...LINE_OVERLAY,
        color:   def.lineColor,
        title,
        visible: a.visible,
      });
      map.set(a.id, api);
    } else {
      api.applyOptions({
        color:   def.lineColor,
        title,
        visible: a.visible,
      });
    }
  }
}

function paintIndicatorLines(
  map: Map<string, ISeriesApi<'Line'>>,
  merged: CandlestickData<UTCTimestamp>[],
  active: ActiveChartIndicator[],
): void {
  for (const a of active) {
    const api = map.get(a.id);
    if (!api) continue;
    try {
      api.setData(computeOverlayLine(merged, a.kind, a.period));
    } catch {
      /* invalid range */
    }
  }
}

function isActiveLimitForPriceLine(o: MyOrder): boolean {
  if (o.type !== 'LIMIT') return false;
  if (o.price == null || !Number.isFinite(o.price)) return false;
  if (o.status === 'filled' || o.status === 'canceled' || o.status === 'error') return false;
  return true;
}

/** Horizontal limit-order markers on the main series (createPriceLine). */
function syncOrderPriceLines(
  series: ISeriesApi<'Candlestick'>,
  orders: MyOrder[],
  lineByOrderId: Map<string, IPriceLine>,
): void {
  const desired = orders.filter(isActiveLimitForPriceLine);
  const nextIds = new Set(desired.map((o) => o.order_id));

  for (const [id, pl] of [...lineByOrderId.entries()]) {
    if (!nextIds.has(id)) {
      try {
        series.removePriceLine(pl);
      } catch {
        /* series disposed or line already removed */
      }
      lineByOrderId.delete(id);
    }
  }

  for (const o of desired) {
    const color = o.side === 'BUY' ? theme.chart.bull : theme.chart.bear;
    const lineStyle = o.status === 'canceling' ? LineStyle.Dashed : LineStyle.Solid;
    const title = `${o.side === 'BUY' ? 'Buy' : 'Sell'} ${o.qty}`;
    const price = o.price as number;

    let pl = lineByOrderId.get(o.order_id);
    if (!pl) {
      pl = series.createPriceLine({
        price,
        color,
        lineWidth: 2,
        lineStyle,
        lineVisible: true,
        axisLabelVisible: true,
        title,
      });
      lineByOrderId.set(o.order_id, pl);
    } else {
      pl.applyOptions({ price, color, lineStyle, title });
    }
  }
}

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
  const orders = useOrderStore((s) => s.orders);
  const [resolution, setResolution] = useState<ChartResolution>('1s');
  const [intervalMenuOpen, setIntervalMenuOpen] = useState(false);
  const [activeIndicators, setActiveIndicators] = useState<ActiveChartIndicator[]>([]);
  const intervalMenuRef = useRef<HTMLDivElement>(null);
  const indicatorSeriesMapRef = useRef<Map<string, ISeriesApi<'Line'>>>(new Map());
  const orderPriceLineByIdRef = useRef<Map<string, IPriceLine>>(new Map());

  // ── Historical base data (REST + WS buffer merge) ─────────────────────────
  const {
    candles, volumes, isReady, isFetchingOlder, canFetchOlder, fetchOlder,
  } = useOhlcvHistory(resolution);

  // ── Live in-progress candle (ticks on every WS TRADE) ────────────────────
  const { candle, volumeBar, closedBarsForIndicatorsRef } = useCandleAggregator(
    lastTrade,
    resolution,
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const { chartRef, seriesRef, volSeriesRef } = useChartInit(containerRef);

  const addIndicator = useCallback((kind: IndicatorKind) => {
    const def = catalogEntryForKind(kind);
    setActiveIndicators((prev) => {
      if (!def || prev.length >= 8) return prev;
      return [
        ...prev,
        { id: newIndicatorId(), kind, period: def.defaultPeriod, visible: true },
      ];
    });
  }, []);

  const updateIndicatorPeriod = useCallback((id: string, period: number) => {
    setActiveIndicators((prev) =>
      prev.map((a) => {
        if (a.id !== id) return a;
        const def = catalogEntryForKind(a.kind);
        return def ? { ...a, period: clampIndicatorPeriod(def, period) } : a;
      }),
    );
  }, []);

  const toggleIndicatorVisible = useCallback((id: string) => {
    setActiveIndicators((prev) =>
      prev.map((a) => (a.id === id ? { ...a, visible: !a.visible } : a)),
    );
  }, []);

  const removeIndicator = useCallback((id: string) => {
    setActiveIndicators((prev) => prev.filter((a) => a.id !== id));
  }, []);

  useEffect(() => {
    return () => {
      indicatorSeriesMapRef.current.clear();
      orderPriceLineByIdRef.current.clear();
    };
  }, []);

  // Shadow refs so the setData effect doesn't re-run on every live tick
  const candleRef    = useRef(candle);
  const volumeBarRef = useRef(volumeBar);
  useEffect(() => { candleRef.current    = candle;    }, [candle]);
  useEffect(() => { volumeBarRef.current = volumeBar; }, [volumeBar]);

  /** Latest in-progress bar for layout effect (refs avoid stale closure without re-running on every tick). */
  const latestCandleForLayoutRef = useRef<CandlestickData<UTCTimestamp> | null>(null);
  latestCandleForLayoutRef.current = candle;

  // Debounce guard for fetchOlder — prevents firing multiple times while the
  // time scale is still animating to the left edge.
  const fetchOlderDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** lightweight-charts fires subscribeVisibleLogicalRangeChange on every series.update() (live trades). Dedup identical logical ranges so we do not schedule history fetches ~80/s at the left edge. */
  const lastEdgeLogicalRangeRef = useRef<{ from: number; to: number } | null>(null);
  /** Minimum gap between /api/history pan-left requests (prepend still updates range once). */
  const lastOlderFetchAtRef = useRef(0);
  const isFetchingOlderRef = useRef(false);
  useEffect(() => {
    isFetchingOlderRef.current = isFetchingOlder;
  }, [isFetchingOlder]);
  // Latest bar count for visible-range heuristic (avoid effect churn on every tick).
  const candleCountRef = useRef(0);
  candleCountRef.current = candles.length;

  /** Bar count before last full setData — used to restore viewport after pan-left prepend. */
  const prevCandleCountRef = useRef(0);

  // ── Effect 1: Paint base candles when REST data is ready / pan-left prepend
  // useLayoutEffect: setData resets the time scale; restoring logical range in the same
  // frame avoids a blank flash before paint (especially with 1s / large arrays).
  useLayoutEffect(() => {
    if (!isReady || !seriesRef.current || !volSeriesRef.current || !chartRef.current) {
      return;
    }

    const chart = chartRef.current;
    syncIndicatorLineSeries(chart, indicatorSeriesMapRef.current, activeIndicators);
    let oldCount = prevCandleCountRef.current;
    if (candles.length < oldCount) {
      oldCount = 0;
    }

    const prepended =
      oldCount > 0 && candles.length > oldCount ? candles.length - oldCount : 0;
    let logicalBefore: LogicalRange | null = null;
    if (chart && prepended > 0) {
      logicalBefore = chart.timeScale().getVisibleLogicalRange();
    }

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

    const mergedHist = mergeIndicatorCandles(
      candles as CandlestickData<UTCTimestamp>[],
      closedBarsForIndicatorsRef.current,
      latestCandleForLayoutRef.current,
    );
    paintIndicatorLines(indicatorSeriesMapRef.current, mergedHist, activeIndicators);
    syncOrderPriceLines(seriesRef.current, orders, orderPriceLineByIdRef.current);

    if (chart && logicalBefore && prepended > 0) {
      const len = candles.length;
      const from = logicalBefore.from + prepended;
      const to = logicalBefore.to + prepended;
      if (len > 0 && Number.isFinite(from) && Number.isFinite(to)) {
        try {
          chart.timeScale().setVisibleLogicalRange({ from, to });
        } catch {
          /* range may be invalid during extreme zoom; chart will recover */
        }
      }
    }

    prevCandleCountRef.current = candles.length;
  // candles/volumes reference changes on ready + every pan-left prepend
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, candles, volumes, activeIndicators, orders, seriesRef, volSeriesRef, chartRef]);

  // ── Effect 2: Push each live tick to the chart ────────────────────────────
  useEffect(() => {
    if (!isReady || !seriesRef.current || !volSeriesRef.current || !candle || !volumeBar) {
      return;
    }
    try {
      seriesRef.current.update(candle as CandlestickData<UTCTimestamp>);
      volSeriesRef.current.update(volumeBar as HistogramData<UTCTimestamp>);
      const mergedLive = mergeIndicatorCandles(
        candles as CandlestickData<UTCTimestamp>[],
        closedBarsForIndicatorsRef.current,
        candle,
      );
      paintIndicatorLines(indicatorSeriesMapRef.current, mergedLive, activeIndicators);
      chartLog.debug(`tick C=${candle.close} V=${volumeBar.value}`);
    } catch (err) {
      chartLog.error('series.update failed', err);
    }
  }, [isReady, candle, volumeBar, candles, activeIndicators, seriesRef, volSeriesRef]);

  // ── Effect 3: Limit-order price lines (createPriceLine on candlestick series) ─
  // No cleanup on `orders` churn — only sync diff; map cleared when chart unmounts.
  useEffect(() => {
    const series = seriesRef.current;
    if (!isReady || !series) return;
    syncOrderPriceLines(series, orders, orderPriceLineByIdRef.current);
  }, [isReady, orders, seriesRef]);

  // ── Effect 4: Subscribe to time-scale scroll for pan-left fetch ───────────
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !isReady || !canFetchOlder) return;

    const handler = (range: LogicalRange | null) => {
      if (!range || range.from > 2) {
        lastEdgeLogicalRangeRef.current = null;
        return; // not near left edge
      }
      const prev = lastEdgeLogicalRangeRef.current;
      if (
        prev
        && Math.abs(range.from - prev.from) < 1e-6
        && Math.abs(range.to - prev.to) < 1e-6
      ) {
        return; // same viewport as last callback — likely a live candle update, not user pan
      }
      lastEdgeLogicalRangeRef.current = { from: range.from, to: range.to };

      // Zooming out also drives `from` toward 0 (whole series visible). That must NOT
      // trigger pan-left fetch — setData + prepend corrupts the right edge until reload.
      const n = candleCountRef.current;
      const span = range.to - range.from;
      if (n > 8 && span >= n - 3) return;
      if (isFetchingOlderRef.current) return;
      if (Date.now() - lastOlderFetchAtRef.current < OLDER_FETCH_COOLDOWN_MS) return;
      if (fetchOlderDebounceRef.current) return; // already scheduled
      fetchOlderDebounceRef.current = setTimeout(() => {
        fetchOlderDebounceRef.current = null;
        lastOlderFetchAtRef.current = Date.now();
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

  const resolutionLabel =
    INTERVALS.find((i) => i.value === resolution)?.label ?? resolution;

  useEffect(() => {
    if (!intervalMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const el = intervalMenuRef.current;
      if (el && !el.contains(e.target as Node)) setIntervalMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIntervalMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [intervalMenuOpen]);

  return (
    <div className="flex flex-col w-full h-full min-h-0">

      {/* Toolbar */}
      <div
        className="flex flex-wrap items-center gap-0.5 px-2 py-1 shrink-0 border-b sm:gap-1 sm:px-3 sm:py-1.5"
        style={{ backgroundColor: theme.bg.secondary, borderColor: theme.border }}
      >
        {/* Small screens: single icon + current interval, opens list (Binance-style). */}
        <div ref={intervalMenuRef} className="relative shrink-0 md:hidden">
          <button
            type="button"
            className="flex items-center gap-1 rounded border px-1.5 py-1 font-mono text-[0.625rem] transition-colors"
            style={{
              backgroundColor: theme.bg.tertiary,
              color:           theme.text.secondary,
              borderColor:     theme.border,
              cursor:          'pointer',
            }}
            aria-haspopup="listbox"
            aria-expanded={intervalMenuOpen}
            aria-label={`Chart interval, ${resolutionLabel}. Open to change.`}
            onClick={() => setIntervalMenuOpen((o) => !o)}
          >
            <IntervalClockIcon className="shrink-0 opacity-80" />
            <span className="tabular-nums">{resolutionLabel}</span>
            <span className="text-[0.5rem] opacity-70" aria-hidden>
              ▾
            </span>
          </button>
          {intervalMenuOpen && (
            <ul
              role="listbox"
              aria-label="Chart interval"
              className="absolute left-0 top-full z-[50] mt-1 min-w-[5rem] rounded border py-1 shadow-lg"
              style={{
                backgroundColor: theme.bg.secondary,
                borderColor:     theme.border,
              }}
            >
              {INTERVALS.map(({ label, value }) => {
                const active = resolution === value;
                return (
                  <li key={value} role="option" aria-selected={active}>
                    <button
                      type="button"
                      className="w-full px-3 py-1.5 text-left font-mono text-[0.6875rem] transition-colors"
                      style={{
                        backgroundColor: active ? theme.accent + '33' : 'transparent',
                        color:           active ? theme.accent : theme.text.primary,
                        cursor:          'pointer',
                      }}
                      onClick={() => {
                        setResolution(value);
                        setIntervalMenuOpen(false);
                      }}
                    >
                      {label}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* md+: full interval strip */}
        <div className="hidden flex-wrap items-center gap-0.5 md:flex md:gap-1">
          <span
            className="mr-1 font-mono text-[0.625rem] sm:mr-2 sm:text-xs"
            style={{ color: theme.text.muted }}
          >
            Interval
          </span>
          {INTERVALS.map(({ label, value }) => {
            const active = resolution === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => setResolution(value)}
                className="rounded px-1.5 py-px font-mono text-[0.625rem] transition-colors sm:px-2 sm:py-0.5 sm:text-xs"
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
        </div>

        <div
          className="ml-1 flex items-center border-l pl-2 sm:ml-2 sm:pl-3"
          style={{ borderColor: theme.border }}
        >
          <ChartIndicatorsMenu
            activeIndicators={activeIndicators}
            onAdd={addIndicator}
            onUpdatePeriod={updateIndicatorPeriod}
            onToggleVisible={toggleIndicatorVisible}
            onRemove={removeIndicator}
          />
        </div>

        {isFetchingOlder && (
          <span className="ml-1 font-mono text-[0.625rem] sm:ml-2 sm:text-xs" style={{ color: theme.text.muted }}>
            loading…
          </span>
        )}
        {hasData && (
          <span className="ml-auto hidden font-mono text-[0.625rem] sm:inline sm:text-xs" style={{ color: theme.text.muted }}>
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
