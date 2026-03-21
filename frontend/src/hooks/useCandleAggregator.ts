import { useEffect, useRef, useState } from 'react';
import type { CandlestickData, UTCTimestamp } from 'lightweight-charts';
import type { TradeEvent } from '../types/market';
import { candleLog } from '../utils/logger';

export function useCandleAggregator(
  lastTrade: TradeEvent | null,
  intervalSec: 1 | 5 = 1,
): CandlestickData<UTCTimestamp> | null {
  const currentRef    = useRef<CandlestickData<UTCTimestamp> | null>(null);
  const candleCountRef = useRef(0);

  const [displayCandle, setDisplayCandle] =
    useState<CandlestickData<UTCTimestamp> | null>(null);

  // Reset aggregator state whenever the interval changes
  useEffect(() => {
    currentRef.current   = null;
    candleCountRef.current = 0;
    setDisplayCandle(null);
  }, [intervalSec]);

  useEffect(() => {
    if (!lastTrade) return;

    // Round down to the nearest bucket boundary
    const bucketTime = (
      Math.floor(Date.now() / (intervalSec * 1000)) * intervalSec
    ) as UTCTimestamp;
    const { price } = lastTrade;

    if (!currentRef.current || currentRef.current.time !== bucketTime) {
      if (currentRef.current) {
        const c = currentRef.current;
        candleLog.info(
          `Candle #${candleCountRef.current} closed`,
          `O=${c.open}  H=${c.high}  L=${c.low}  C=${c.close}`,
        );
      }

      candleCountRef.current += 1;
      currentRef.current = {
        time: bucketTime,
        open:  price,
        high:  price,
        low:   price,
        close: price,
      };
      candleLog.info(
        `Candle #${candleCountRef.current} opened`,
        `@ $${price}`,
        `(t=${bucketTime}, interval=${intervalSec}s)`,
      );
    } else {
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
  }, [lastTrade, intervalSec]);

  return displayCandle;
}
