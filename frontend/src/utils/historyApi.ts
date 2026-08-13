import { getApiBaseUrl } from './envEndpoints';
import type { ChartResolution, HistoryApiResponse } from '../types/market';

export async function fetchHistoryCandles(
  resolution: ChartResolution,
  start: number,
  end: number,
  signal?: AbortSignal,
): Promise<HistoryApiResponse> {
  const url = `${getApiBaseUrl()}/api/history?resolution=${resolution}&start=${start}&end=${end}`;
  const resp = await fetch(url, { signal });
  if (!resp.ok) throw new Error(`History fetch failed: ${resp.status}`);
  return resp.json() as Promise<HistoryApiResponse>;
}
