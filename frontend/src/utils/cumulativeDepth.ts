/**
 * Build stepped cumulative depth polygons in viewBox coordinates (price on X, cum qty on Y).
 * Bids: cumulate from best (highest price) toward worse; asks: from best (lowest) upward.
 */

export type DepthPolygons = {
  bidPath:     string;
  askPath:     string;
  midX:        number | null;
  lastPriceX:  number | null;
};

/** ViewBox inset; geometry still fills width when SVG is stretched (preserveAspectRatio none). */
const PAD = 1;

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export function buildCumulativeDepthPolygons(
  bids: [number, number][],
  asks: [number, number][],
  vbW: number,
  vbH: number,
  lastPrice: number | null = null,
): DepthPolygons {
  const b = [...bids].sort((x, y) => y[0] - x[0]);
  const a = [...asks].sort((x, y) => x[0] - y[0]);
  if (b.length === 0 && a.length === 0) {
    return { bidPath: '', askPath: '', midX: null, lastPriceX: null };
  }

  const bidCum: { p: number; c: number }[] = [];
  let run = 0;
  for (const [p, q] of b) {
    run += q;
    bidCum.push({ p, c: run });
  }

  const askCum: { p: number; c: number }[] = [];
  run = 0;
  for (const [p, q] of a) {
    run += q;
    askCum.push({ p, c: run });
  }

  const prices = [...b.map((x) => x[0]), ...a.map((x) => x[0])];
  let minP = Math.min(...prices);
  let maxP = Math.max(...prices);
  if (lastPrice != null && Number.isFinite(lastPrice)) {
    minP = Math.min(minP, lastPrice);
    maxP = Math.max(maxP, lastPrice);
  }
  if (minP === maxP) {
    minP -= 1e-6;
    maxP += 1e-6;
  }

  const maxCum = Math.max(
    bidCum.length ? bidCum[bidCum.length - 1].c : 0,
    askCum.length ? askCum[askCum.length - 1].c : 0,
    1,
  );

  const innerW = vbW - PAD * 2;
  const innerH = vbH - PAD * 2;

  const mapX = (p: number) => PAD + ((p - minP) / (maxP - minP)) * innerW;
  const mapY = (c: number) => vbH - PAD - (c / maxCum) * innerH;

  let bidPath = '';
  if (bidCum.length > 0) {
    const parts: string[] = [];
    const p0 = b[0][0];
    parts.push(`M ${mapX(p0).toFixed(2)} ${mapY(0).toFixed(2)}`);
    parts.push(`L ${mapX(p0).toFixed(2)} ${mapY(bidCum[0].c).toFixed(2)}`);
    for (let i = 1; i < bidCum.length; i++) {
      const prev = bidCum[i - 1];
      const cur = bidCum[i];
      parts.push(`L ${mapX(cur.p).toFixed(2)} ${mapY(prev.c).toFixed(2)}`);
      parts.push(`L ${mapX(cur.p).toFixed(2)} ${mapY(cur.c).toFixed(2)}`);
    }
    const last = bidCum[bidCum.length - 1];
    parts.push(`L ${mapX(last.p).toFixed(2)} ${mapY(0).toFixed(2)}`);
    parts.push('Z');
    bidPath = parts.join(' ');
  }

  let askPath = '';
  if (askCum.length > 0) {
    const parts: string[] = [];
    const p0 = a[0][0];
    parts.push(`M ${mapX(p0).toFixed(2)} ${mapY(0).toFixed(2)}`);
    parts.push(`L ${mapX(p0).toFixed(2)} ${mapY(askCum[0].c).toFixed(2)}`);
    for (let i = 1; i < askCum.length; i++) {
      const prev = askCum[i - 1];
      const cur = askCum[i];
      parts.push(`L ${mapX(cur.p).toFixed(2)} ${mapY(prev.c).toFixed(2)}`);
      parts.push(`L ${mapX(cur.p).toFixed(2)} ${mapY(cur.c).toFixed(2)}`);
    }
    const last = askCum[askCum.length - 1];
    parts.push(`L ${mapX(last.p).toFixed(2)} ${mapY(0).toFixed(2)}`);
    parts.push('Z');
    askPath = parts.join(' ');
  }

  let midX: number | null = null;
  if (b.length > 0 && a.length > 0) {
    const mid = (b[0][0] + a[0][0]) / 2;
    midX = clamp(mapX(mid), PAD, vbW - PAD);
  }

  let lastPriceX: number | null = null;
  if (lastPrice != null && Number.isFinite(lastPrice)) {
    lastPriceX = clamp(mapX(lastPrice), PAD, vbW - PAD);
  }

  return { bidPath, askPath, midX, lastPriceX };
}
