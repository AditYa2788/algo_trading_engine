import { useEffect, useRef, useState } from 'react';
import type { CandlestickData, UTCTimestamp } from 'lightweight-charts';
import type { TradeEvent } from '../types/market';
import { candleLog } from '../utils/logger';

/**
 * Aggregates incoming TRADE events into 1-second OHLCV candlestick bars.
 *
 * Returns the live in-progress candle on every trade tick. The chart component
 * calls `series.update(candle)` on each change; lightweight-charts internally
 * retains all closed candles so we never need to manage history here.
 */
export function useCandleAggregator(
  lastTrade: TradeEvent | null,
): CandlestickData<UTCTimestamp> | null {
  const currentRef = useRef<CandlestickData<UTCTimestamp> | null>(null);
  const candleCountRef = useRef(0);

  const [displayCandle, setDisplayCandle] =
    useState<CandlestickData<UTCTimestamp> | null>(null);

  useEffect(() => {
    if (!lastTrade) return;

    const bucketTime = Math.floor(Date.now() / 1000) as UTCTimestamp;
    const { price } = lastTrade;

    if (!currentRef.current || currentRef.current.time !== bucketTime) {
      // Log the closing candle before starting a new one
      if (currentRef.current) {
        const c = currentRef.current;
        candleLog.info(
          `Candle #${candleCountRef.current} closed`,
          `O=${c.open}  H=${c.high}  L=${c.low}  C=${c.close}`,
        );
      }

      // New 1-second bucket — open a fresh candle
      candleCountRef.current += 1;
      currentRef.current = {
        time: bucketTime,
        open: price,
        high: price,
        low: price,
        close: price,
      };
      candleLog.info(
        `Candle #${candleCountRef.current} opened`,
        `@ $${price}`,
        `(t=${bucketTime})`,
      );
    } else {
      // Same bucket — update the live candle in place
      currentRef.current = {
        ...currentRef.current,
        high:  Math.max(currentRef.current.high, price),
        low:   Math.min(currentRef.current.low,  price),
        close: price,
      };
      candleLog.debug(
        `Candle #${candleCountRef.current} tick`,
        `close=$${price}`,
        `H=${currentRef.current.high}  L=${currentRef.current.low}`,
      );
    }

    setDisplayCandle({ ...currentRef.current });
  }, [lastTrade]);

  return displayCandle;
}
