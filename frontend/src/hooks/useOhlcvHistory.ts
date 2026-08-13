/**
 * useOhlcvHistory — fetches REST candles and merges with the live WS feed.
 *
 * State machine:
 *   buffering → ready
 *
 * buffering: WS TRADE events are accumulated in wsBufferRef.
 *   REST fetch runs in the background.
 *
 * ready: REST candles are set as base data.
 *   WS buffer trades that fall inside the current open bucket are aggregated
 *   and appended as the in-progress candle.
 *   Future WS trades are handled by useCandleAggregator in the chart.
 *
 * Pan-left: fetchOlder() fetches an earlier window and prepends to candles.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CandlestickData, HistogramData, UTCTimestamp } from 'lightweight-charts';
import { useMarketStore } from '../store/marketStore';
import { fetchHistoryCandles } from '../utils/historyApi';
import {
  aggregateToCandles,
  utcSecondsToChartLocalDisplay,
  BULL_VOL,
  BEAR_VOL,
  RESOLUTION_SECONDS,
  INITIAL_WINDOW,
} from '../utils/chartAggregation';
import type { ChartResolution, HistoryTradeEntry, OhlcvCandle } from '../types/market';

export type OhlcvHistoryResult = {
  candles:         CandlestickData<UTCTimestamp>[];
  volumes:         HistogramData<UTCTimestamp>[];
  isReady:         boolean;
  isFetchingOlder: boolean;
  canFetchOlder:   boolean;
  fetchOlder:      () => void;
};

function isValidOhlcvRow(c: OhlcvCandle): boolean {
  return (
    Number.isFinite(c.t)
    && Number.isFinite(c.o)
    && Number.isFinite(c.h)
    && Number.isFinite(c.l)
    && Number.isFinite(c.c)
    && Number.isFinite(c.v)
  );
}

function toChartPair(c: OhlcvCandle): {
  candle: CandlestickData<UTCTimestamp>;
  volume: HistogramData<UTCTimestamp>;
} {
  const t = utcSecondsToChartLocalDisplay(c.t) as UTCTimestamp;
  return {
    candle: { time: t, open: c.o, high: c.h, low: c.l, close: c.c },
    volume: { time: t, value: c.v, color: c.c >= c.o ? BULL_VOL : BEAR_VOL },
  };
}

export function useOhlcvHistory(resolution: ChartResolution): OhlcvHistoryResult {
  const lastTrade     = useMarketStore((s) => s.lastTrade);
  const historyTrades = useMarketStore((s) => s.historyTrades);

  const [candles, setCandles] = useState<CandlestickData<UTCTimestamp>[]>([]);
  const [volumes, setVolumes] = useState<HistogramData<UTCTimestamp>[]>([]);
  const [isReady, setIsReady] = useState(false);
  const [isFetchingOlder, setIsFetchingOlder] = useState(false);
  const [canFetchOlder, setCanFetchOlder]     = useState(true);

  /** Mirrors isFetchingOlder for fetchOlder guard without changing callback identity every fetch */
  const isFetchingOlderRef = useRef(false);

  // Trades buffered while REST fetch is in-flight
  const wsBufferRef  = useRef<HistoryTradeEntry[]>([]);
  // 'buffering' until REST resolves; 'ready' after
  const phaseRef     = useRef<'buffering' | 'ready'>('buffering');
  // Oldest candle ts we've fetched — used as end for fetchOlder
  const oldestTsRef  = useRef(0);
  const fetchCtrlRef = useRef<AbortController | null>(null);

  // ── Buffer live WS trades while REST is loading ───────────────────────────
  useEffect(() => {
    if (phaseRef.current === 'ready') return;
    if (!lastTrade?.ts) return;
    wsBufferRef.current.push({
      price: lastTrade.price, volume: lastTrade.volume, ts: lastTrade.ts,
    });
  }, [lastTrade]);

  // ── If WS HISTORY frame arrives while still buffering, merge into buffer ──
  useEffect(() => {
    if (!historyTrades || phaseRef.current === 'ready') return;
    const seen = new Set(wsBufferRef.current.map((t) => t.ts));
    for (const t of historyTrades) {
      if (!seen.has(t.ts)) wsBufferRef.current.push(t);
    }
  }, [historyTrades]);

  // ── Main effect: runs on mount + resolution change ────────────────────────
  useEffect(() => {
    phaseRef.current = 'buffering';
    setIsReady(false);
    setCandles([]);
    setVolumes([]);
    setCanFetchOlder(true);
    wsBufferRef.current = [];

    // Pre-seed buffer from already-arrived HISTORY frame
    if (historyTrades) {
      wsBufferRef.current = [...historyTrades];
    }

    fetchCtrlRef.current?.abort();
    const ctrl = new AbortController();
    fetchCtrlRef.current = ctrl;

    const intervalSec = RESOLUTION_SECONDS[resolution];
    const now   = Math.floor(Date.now() / 1000);
    const start = now - INITIAL_WINDOW[resolution];

    fetchHistoryCandles(resolution, start, now, ctrl.signal)
      .then((resp) => {
        if (ctrl.signal.aborted) return;

        const cs: CandlestickData<UTCTimestamp>[] = [];
        const vs: HistogramData<UTCTimestamp>[]   = [];
        for (const c of resp.data) {
          if (!isValidOhlcvRow(c)) continue;
          const { candle, volume } = toChartPair(c);
          cs.push(candle);
          vs.push(volume);
        }

        // The current open bucket is NOT in REST yet — candle_builder only
        // finalizes completed buckets. Merge WS buffer trades from that bucket.
        const currentBucketStart = Math.floor(now / intervalSec) * intervalSec;

        // Also fold in historyTrades if they arrived during the fetch
        if (historyTrades) {
          const seen = new Set(wsBufferRef.current.map((t) => t.ts));
          for (const t of historyTrades) {
            if (!seen.has(t.ts)) wsBufferRef.current.push(t);
          }
        }

        const bufferInCurrentBucket = wsBufferRef.current.filter(
          (t) => t.ts >= currentBucketStart,
        );

        if (bufferInCurrentBucket.length > 0) {
          const { candles: partial, volumes: pVols } = aggregateToCandles(
            bufferInCurrentBucket, intervalSec,
          );
          for (let i = 0; i < partial.length; i++) {
            const last = cs.length - 1;
            // Replace if same bucket (unlikely but safe), otherwise append
            if (last >= 0 && cs[last].time === partial[i].time) {
              cs[last] = partial[i];
              vs[last] = pVols[i];
            } else {
              cs.push(partial[i]);
              vs.push(pVols[i]);
            }
          }
        }

        let oldestTs = currentBucketStart;
        for (const c of resp.data) {
          if (isValidOhlcvRow(c)) {
            oldestTs = c.t;
            break;
          }
        }
        oldestTsRef.current = oldestTs;
        phaseRef.current    = 'ready';
        setCandles(cs);
        setVolumes(vs);
        setIsReady(true);
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        console.error('[useOhlcvHistory] REST fetch failed, falling back to WS buffer:', err);
        // Degrade gracefully: show whatever WS trades we have
        const intervalSec = RESOLUTION_SECONDS[resolution];
        const { candles: fb, volumes: fv } = aggregateToCandles(
          wsBufferRef.current, intervalSec,
        );
        phaseRef.current = 'ready';
        setCandles(fb);
        setVolumes(fv);
        setIsReady(true);
        setCanFetchOlder(false); // REST unavailable, nothing to pan into
      });

    return () => ctrl.abort();
  // historyTrades excluded: handled by the separate effect above
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolution]);

  // ── Pan-left: called by chart when user scrolls to the left edge ──────────
  const fetchOlder = useCallback(() => {
    if (isFetchingOlderRef.current || !isReady || !canFetchOlder) return;
    if (oldestTsRef.current === 0) return;

    const end   = oldestTsRef.current;
    const start = end - INITIAL_WINDOW[resolution];
    if (end <= start) { setCanFetchOlder(false); return; }

    fetchCtrlRef.current?.abort();
    const ctrl = new AbortController();
    fetchCtrlRef.current = ctrl;
    isFetchingOlderRef.current = true;
    setIsFetchingOlder(true);

    fetchHistoryCandles(resolution, start, end, ctrl.signal)
      .then((resp) => {
        if (ctrl.signal.aborted) return;
        if (resp.data.length === 0) { setCanFetchOlder(false); return; }

        // API range is inclusive on `end`; that score equals the oldest bar already in state.
        // Prepending that row again duplicates `time` → lightweight-charts can throw (Value is null).
        const boundaryTs = oldestTsRef.current;
        const rows = resp.data.filter((c) => c.t < boundaryTs && isValidOhlcvRow(c));
        if (rows.length === 0) {
          setCanFetchOlder(false);
          return;
        }

        const cs: CandlestickData<UTCTimestamp>[] = [];
        const vs: HistogramData<UTCTimestamp>[]   = [];
        for (const c of rows) {
          const { candle, volume } = toChartPair(c);
          cs.push(candle);
          vs.push(volume);
        }

        oldestTsRef.current = rows[0].t;
        setCandles((prev) => [...cs, ...prev]);
        setVolumes((prev) => [...vs, ...prev]);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) console.error('[useOhlcvHistory] fetchOlder failed:', err);
      })
      .finally(() => {
        isFetchingOlderRef.current = false;
        setIsFetchingOlder(false);
      });
  }, [resolution, isReady, canFetchOlder]);

  return { candles, volumes, isReady, isFetchingOlder, canFetchOlder, fetchOlder };
}
