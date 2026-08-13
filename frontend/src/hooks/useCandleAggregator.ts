import { useEffect, useRef, useState, type RefObject } from 'react';
import type { CandlestickData, UTCTimestamp } from 'lightweight-charts';
import type { ChartResolution, TradeEvent } from '../types/market';
import { candleLog } from '../utils/logger';
import {
  utcSecondsToChartLocalDisplay,
  RESOLUTION_SECONDS,
  BULL_VOL,
  BEAR_VOL,
} from '../utils/chartAggregation';

export type VolumeBar = {
  time:  UTCTimestamp;
  value: number;
  color: string;
};

/** Max closed buckets kept for indicator math (rest history comes from REST). */
const INDICATOR_CLOSED_CAP = 12_000;

export type CandleAggResult = {
  candle:    CandlestickData<UTCTimestamp> | null;
  volumeBar: VolumeBar | null;
  /** Bars finalized on bucket roll since mount — merge with REST for SMA/EMA (ref, not state). */
  closedBarsForIndicatorsRef: RefObject<CandlestickData<UTCTimestamp>[]>;
};

export function useCandleAggregator(
  lastTrade: TradeEvent | null,
  resolution: ChartResolution = '1s',
): CandleAggResult {
  const intervalSec    = RESOLUTION_SECONDS[resolution];
  const currentRef     = useRef<CandlestickData<UTCTimestamp> | null>(null);
  const volumeRef      = useRef<number>(0);
  const candleCountRef = useRef(0);
  const closedBarsForIndicatorsRef = useRef<CandlestickData<UTCTimestamp>[]>([]);

  const [displayCandle, setDisplayCandle] =
    useState<CandlestickData<UTCTimestamp> | null>(null);
  const [displayVolume, setDisplayVolume] = useState<VolumeBar | null>(null);

  // Reset aggregator state whenever the resolution changes
  useEffect(() => {
    currentRef.current   = null;
    volumeRef.current    = 0;
    candleCountRef.current = 0;
    closedBarsForIndicatorsRef.current = [];
    setDisplayCandle(null);
    setDisplayVolume(null);
  }, [resolution]);

  useEffect(() => {
    if (!lastTrade) return;

    // Bucket in real UTC seconds (server `ts` when present), then map for chart display.
    const tsSec = lastTrade.ts ?? Date.now() / 1000;
    const bucketUtc = Math.floor(tsSec / intervalSec) * intervalSec;
    const bucketTime = utcSecondsToChartLocalDisplay(bucketUtc) as UTCTimestamp;
    const { price, volume } = lastTrade;

    if (!currentRef.current || currentRef.current.time !== bucketTime) {
      if (currentRef.current) {
        const c = currentRef.current;
        candleLog.info(
          `Candle #${candleCountRef.current} closed`,
          `O=${c.open}  H=${c.high}  L=${c.low}  C=${c.close}  V=${volumeRef.current}`,
        );
        closedBarsForIndicatorsRef.current.push({ ...c });
        if (closedBarsForIndicatorsRef.current.length > INDICATOR_CLOSED_CAP) {
          closedBarsForIndicatorsRef.current = closedBarsForIndicatorsRef.current.slice(
            -Math.floor(INDICATOR_CLOSED_CAP / 2),
          );
        }
      }

      candleCountRef.current += 1;
      volumeRef.current = volume;
      currentRef.current = {
        time:  bucketTime,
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
      volumeRef.current += volume;
      candleLog.debug(
        `Candle #${candleCountRef.current} tick`,
        `close=$${price}  vol=${volumeRef.current}`,
        `H=${currentRef.current.high}  L=${currentRef.current.low}`,
      );
    }

    const c = currentRef.current;
    setDisplayCandle({ ...c });
    setDisplayVolume({
      time:  bucketTime,
      value: volumeRef.current,
      color: c.close >= c.open ? BULL_VOL : BEAR_VOL,
    });
  }, [lastTrade, intervalSec]);

  return { candle: displayCandle, volumeBar: displayVolume, closedBarsForIndicatorsRef };
}
