/**
 * Overlay indicators: technicalindicators + alignment to candle times.
 * Periods are always in bars (candles) for the active chart interval — changing
 * interval changes bar duration but not the meaning of “20-period SMA”.
 */

import type { CandlestickData, UTCTimestamp } from 'lightweight-charts';
import { sma, ema } from 'technicalindicators';
import { theme } from '../theme';

export type IndicatorKind = 'SMA' | 'EMA';

export type ActiveChartIndicator = {
  id:      string;
  kind:    IndicatorKind;
  period:  number;
  visible: boolean;
};

export type IndicatorCatalogEntry = {
  kind:          IndicatorKind;
  shortLabel:    string;
  label:         string;
  /** Lowercased tokens for search */
  searchBlob:    string;
  defaultPeriod: number;
  minPeriod:     number;
  maxPeriod:     number;
  lineColor:     string;
};

export const INDICATOR_CATALOG: IndicatorCatalogEntry[] = [
  {
    kind:          'SMA',
    shortLabel:    'SMA',
    label:         'Simple Moving Average',
    searchBlob:    'sma simple moving average mean',
    defaultPeriod: 20,
    minPeriod:     2,
    maxPeriod:     500,
    lineColor:     theme.accent,
  },
  {
    kind:          'EMA',
    shortLabel:    'EMA',
    label:         'Exponential Moving Average',
    searchBlob:    'ema exponential moving average',
    defaultPeriod: 12,
    minPeriod:     2,
    maxPeriod:     500,
    lineColor:     '#d29922',
  },
];

export function catalogEntryForKind(kind: IndicatorKind): IndicatorCatalogEntry | undefined {
  return INDICATOR_CATALOG.find((c) => c.kind === kind);
}

export function filterIndicatorCatalog(query: string): IndicatorCatalogEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return INDICATOR_CATALOG;
  const tokens = q.split(/\s+/).filter(Boolean);
  return INDICATOR_CATALOG.filter((c) => {
    const blob = `${c.searchBlob} ${c.label} ${c.shortLabel}`.toLowerCase();
    return tokens.every((t) => blob.includes(t));
  });
}

export function clampIndicatorPeriod(entry: IndicatorCatalogEntry, period: number): number {
  const p = Math.round(period);
  if (!Number.isFinite(p)) return entry.defaultPeriod;
  return Math.min(entry.maxPeriod, Math.max(entry.minPeriod, p));
}

export function newIndicatorId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `ind-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export type LinePoint = { time: UTCTimestamp; value: number };

/**
 * Build the close series for overlays: REST history + each bucket closed on the client
 * since load (rolled) + in-progress bar. REST alone misses every closed bar after fetch
 * (chart only gets those via series.update), which flattens SMA/EMA on the right.
 */
export function mergeIndicatorCandles(
  restCandles: CandlestickData<UTCTimestamp>[],
  rolledClosed: readonly CandlestickData<UTCTimestamp>[],
  live: CandlestickData<UTCTimestamp> | null,
): CandlestickData<UTCTimestamp>[] {
  const merged: CandlestickData<UTCTimestamp>[] =
    restCandles.length > 0 ? [...restCandles] : [];

  const appendOrReplace = (bar: CandlestickData<UTCTimestamp>) => {
    const last = merged[merged.length - 1];
    if (last && bar.time < last.time) return;
    if (last && bar.time === last.time) {
      merged[merged.length - 1] = bar;
    } else {
      merged.push(bar);
    }
  };

  for (const r of rolledClosed) {
    appendOrReplace(r);
  }
  if (live) {
    appendOrReplace(live);
  }

  if (merged.length === 0 && live) return [live];
  return merged;
}

function alignToCandles(
  candles: CandlestickData<UTCTimestamp>[],
  period: number,
  values: number[],
): LinePoint[] {
  const out: LinePoint[] = [];
  for (let i = 0; i < values.length; i++) {
    const idx = period - 1 + i;
    if (idx >= candles.length) break;
    const v = values[i];
    if (typeof v === 'number' && Number.isFinite(v)) {
      out.push({ time: candles[idx].time, value: v });
    }
  }
  return out;
}

export function computeSmaLine(
  merged: CandlestickData<UTCTimestamp>[],
  period: number,
): LinePoint[] {
  if (merged.length < period) return [];
  const closes = merged.map((c) => c.close);
  const values = sma({ period, values: closes });
  return alignToCandles(merged, period, values);
}

export function computeEmaLine(
  merged: CandlestickData<UTCTimestamp>[],
  period: number,
): LinePoint[] {
  if (merged.length < period) return [];
  const closes = merged.map((c) => c.close);
  const values = ema({ period, values: closes });
  return alignToCandles(merged, period, values);
}

export function computeOverlayLine(
  merged: CandlestickData<UTCTimestamp>[],
  kind: IndicatorKind,
  period: number,
): LinePoint[] {
  if (kind === 'SMA') return computeSmaLine(merged, period);
  return computeEmaLine(merged, period);
}
