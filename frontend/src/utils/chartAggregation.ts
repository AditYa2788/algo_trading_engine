/**
 * Pure aggregation utilities for the candlestick chart.
 *
 * To add a new series (e.g. moving average, VWAP):
 *  1. Add a new aggregation function here that takes HistoryTradeEntry[] and
 *     returns the series data array typed for its series kind.
 *  2. Register the series in useChartInit.ts.
 *  3. Call your new function alongside aggregateToCandles() in CandlestickChart.tsx.
 */

import type { CandlestickData, HistogramData, UTCTimestamp } from 'lightweight-charts';
import { theme } from '../theme';
import type { ChartResolution, HistoryTradeEntry } from '../types/market';

export const RESOLUTION_SECONDS: Record<ChartResolution, number> = {
  '1s': 1, '5s': 5, '15s': 15, '1m': 60, '5m': 300, '15m': 900, '1h': 3600,
};

/** How many seconds of history to request per resolution on each fetch.
 *  Matches candle_builder retention defaults — no point asking for more than what's stored. */
export const INITIAL_WINDOW: Record<ChartResolution, number> = {
  '1s':  86_400,          // 24 h
  '5s':  86_400,          // 24 h
  '15s': 86_400,          // 24 h
  '1m':  7  * 86_400,     // 7 d
  '5m':  30 * 86_400,     // 30 d
  '15m': 30 * 86_400,     // 30 d
  '1h':  90 * 86_400,     // 90 d
};

/** Histogram bar fills — muted vs candle bodies so volume reads as background. */
export const BULL_VOL = theme.chart.bull + '66';
export const BEAR_VOL = theme.chart.bear + '66';

export type AggregatedData = {
  candles: CandlestickData<UTCTimestamp>[];
  volumes: HistogramData<UTCTimestamp>[];
};

/**
 * Lightweight Charts treats bar `time` as UTC for the scale; tick labels follow that,
 * so wall clocks in IST (etc.) look "hours behind" unless we remap.
 * See: https://tradingview.github.io/lightweight-charts/docs/time-zones
 *
 * Re-encodes a real UTC epoch second so the library prints the same **local** clock
 * digits the user expects (browser timezone, e.g. Asia/Kolkata).
 */
export function utcSecondsToChartLocalDisplay(utcSec: number): number {
  const d = new Date(utcSec * 1000);
  return (
    Date.UTC(
      d.getFullYear(),
      d.getMonth(),
      d.getDate(),
      d.getHours(),
      d.getMinutes(),
      d.getSeconds(),
      d.getMilliseconds(),
    ) / 1000
  );
}

/**
 * Aggregate raw trade entries (oldest → newest) into OHLCV candle data and
 * matching volume histogram bars for the given interval bucket size.
 *
 * Both arrays are time-aligned: index N in `candles` and `volumes` share the
 * same `time` value, so they render in perfect sync on the chart.
 */
export function aggregateToCandles(
  trades: HistoryTradeEntry[],
  intervalSec: number,
): AggregatedData {
  type Bucket = { candle: CandlestickData<UTCTimestamp>; volume: number };
  const buckets = new Map<number, Bucket>();

  for (const trade of trades) {
    const bucketUtc = Math.floor(trade.ts / intervalSec) * intervalSec;
    const t = utcSecondsToChartLocalDisplay(bucketUtc) as UTCTimestamp;
    const b = buckets.get(t);
    if (!b) {
      buckets.set(t, {
        candle: {
          time:  t,
          open:  trade.price,
          high:  trade.price,
          low:   trade.price,
          close: trade.price,
        },
        volume: trade.volume,
      });
    } else {
      b.candle.high  = Math.max(b.candle.high, trade.price);
      b.candle.low   = Math.min(b.candle.low,  trade.price);
      b.candle.close = trade.price;
      b.volume      += trade.volume;
    }
  }

  const sorted = Array.from(buckets.values())
    .sort((a, b) => (a.candle.time as number) - (b.candle.time as number));

  return {
    candles: sorted.map((b) => b.candle),
    volumes: sorted.map((b) => ({
      time:  b.candle.time,
      value: b.volume,
      color: b.candle.close >= b.candle.open ? BULL_VOL : BEAR_VOL,
    })),
  };
}
