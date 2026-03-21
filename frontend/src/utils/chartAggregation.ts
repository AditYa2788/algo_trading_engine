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
import type { HistoryTradeEntry } from '../types/market';

export const BULL_VOL = theme.chart.bull + 'aa'; // ~67% opacity
export const BEAR_VOL = theme.chart.bear + 'aa';

export type AggregatedData = {
  candles: CandlestickData<UTCTimestamp>[];
  volumes: HistogramData<UTCTimestamp>[];
};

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
    const t = (Math.floor(trade.ts / intervalSec) * intervalSec) as UTCTimestamp;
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
