import { useEffect, useRef, useState } from 'react';
import type { CandlestickData, UTCTimestamp } from 'lightweight-charts';
import type { ChartResolution, TradeEvent } from '../types/market';
import { theme } from '../theme';
import { candleLog } from '../utils/logger';
import { utcSecondsToChartLocalDisplay, RESOLUTION_SECONDS } from '../utils/chartAggregation';

export type VolumeBar = {
  time:  UTCTimestamp;
  value: number;
  color: string;
};

export type CandleAggResult = {
  candle:    CandlestickData<UTCTimestamp> | null;
  volumeBar: VolumeBar | null;
};

const BULL_COLOR = theme.chart.bull + 'aa'; // ~67% opacity
const BEAR_COLOR = theme.chart.bear + 'aa';

export function useCandleAggregator(
  lastTrade: TradeEvent | null,
  resolution: ChartResolution = '1s',
): CandleAggResult {
  const intervalSec    = RESOLUTION_SECONDS[resolution];
  const currentRef     = useRef<CandlestickData<UTCTimestamp> | null>(null);
  const volumeRef      = useRef<number>(0);
  const candleCountRef = useRef(0);

  const [displayCandle, setDisplayCandle] =
    useState<CandlestickData<UTCTimestamp> | null>(null);
  const [displayVolume, setDisplayVolume] = useState<VolumeBar | null>(null);

  // Reset aggregator state whenever the resolution changes
  useEffect(() => {
    currentRef.current   = null;
    volumeRef.current    = 0;
    candleCountRef.current = 0;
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
      color: c.close >= c.open ? BULL_COLOR : BEAR_COLOR,
    });
  }, [lastTrade, intervalSec]);

  return { candle: displayCandle, volumeBar: displayVolume };
}
