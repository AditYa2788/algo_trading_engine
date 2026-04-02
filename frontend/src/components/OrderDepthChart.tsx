import { memo, useMemo } from 'react';
import { theme } from '../theme';
import { buildCumulativeDepthPolygons } from '../utils/cumulativeDepth';

const VB_W = 240;
const VB_H = 72;

type Props = {
  bids:       [number, number][];
  asks:       [number, number][];
  lastPrice:  number | null;
  /** Merged onto root (e.g. responsive borders when chart sits below the ladder on mobile). */
  className?: string;
};

export const OrderDepthChart = memo(function OrderDepthChart({ bids, asks, lastPrice, className }: Props) {
  const { bidPath, askPath, midX, lastPriceX } = useMemo(
    () => buildCumulativeDepthPolygons(bids, asks, VB_W, VB_H, lastPrice),
    [bids, asks, lastPrice],
  );

  const empty = !bidPath && !askPath;

  return (
    <div
      className={`shrink-0 px-3 py-2 border-b ${className ?? ''}`}
      style={{ borderColor: theme.border, backgroundColor: theme.bg.secondary }}
    >
      <div className="flex items-center justify-between mb-1.5">
        <span
          className="text-[10px] font-mono font-semibold uppercase tracking-wider"
          style={{ color: theme.text.secondary }}
        >
          Market depth
        </span>
        <span className="text-[9px] font-mono" style={{ color: theme.text.muted }}>
          cum. size
        </span>
      </div>
      {empty ? (
        <div
          className="h-[72px] flex items-center justify-center rounded-md border"
          style={{
            borderColor: theme.border,
            backgroundColor: theme.bg.primary,
          }}
        >
          <span className="font-mono text-[10px]" style={{ color: theme.text.muted }}>
            No depth
          </span>
        </div>
      ) : (
        <div
          className="rounded-md border overflow-hidden"
          style={{ borderColor: theme.border, backgroundColor: theme.bg.primary }}
        >
          <svg
            viewBox={`0 0 ${VB_W} ${VB_H}`}
            className="w-full h-[72px] block"
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="Cumulative bid and ask depth"
          >
            <rect width={VB_W} height={VB_H} fill={theme.bg.secondary} />
            {midX !== null && (
              <line
                x1={midX}
                y1={2}
                x2={midX}
                y2={VB_H - 2}
                stroke={theme.border}
                strokeWidth={0.75}
                strokeDasharray="3 3"
                opacity={0.85}
              />
            )}
            {bidPath && (
              <path
                d={bidPath}
                fill={theme.trade.bid}
                fillOpacity={0.22}
                stroke={theme.trade.bid}
                strokeOpacity={0.38}
                strokeWidth={0.5}
              />
            )}
            {askPath && (
              <path
                d={askPath}
                fill={theme.trade.ask}
                fillOpacity={0.22}
                stroke={theme.trade.ask}
                strokeOpacity={0.38}
                strokeWidth={0.5}
              />
            )}
            {lastPriceX !== null && (
              <line
                x1={lastPriceX}
                y1={1}
                x2={lastPriceX}
                y2={VB_H - 1}
                stroke={theme.accent}
                strokeWidth={1.25}
                pointerEvents="none"
              />
            )}
          </svg>
        </div>
      )}
    </div>
  );
});
