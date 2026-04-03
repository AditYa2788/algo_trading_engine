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
  /** Stretch SVG with the column so extra vertical space is used (desktop sidebar). */
  fillHeight?: boolean;
};

export const OrderDepthChart = memo(function OrderDepthChart({
  bids,
  asks,
  lastPrice,
  className,
  fillHeight = false,
}: Props) {
  const { bidPath, askPath, midX, lastPriceX } = useMemo(
    () => buildCumulativeDepthPolygons(bids, asks, VB_W, VB_H, lastPrice),
    [bids, asks, lastPrice],
  );

  const empty = !bidPath && !askPath;

  // fillHeight: SVG must stay in flex flow — absolute-only children collapse height in nested flex.
  const svgClass = fillHeight
    ? 'block min-h-[4.5rem] w-full min-w-0 flex-1'
    : 'block h-[4.5rem] w-full';

  const depthSvg = (
    <svg
      viewBox={`0 0 ${VB_W} ${VB_H}`}
      className={svgClass}
      preserveAspectRatio="none"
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
  );

  return (
    <div
      className={`border-b py-2 ${fillHeight ? 'flex min-h-[4.5rem] flex-1 flex-col overflow-hidden' : 'shrink-0'} ${className ?? ''}`}
      style={{ borderColor: theme.border, backgroundColor: theme.bg.secondary }}
    >
      <div className="mb-1.5 flex shrink-0 items-center justify-center px-3">
        <span
          className="text-[0.625rem] font-mono font-semibold uppercase tracking-wider"
          style={{ color: theme.text.secondary }}
        >
          Market depth
        </span>
      </div>
      {empty ? (
        <div
          className={`flex w-full items-center justify-center ${fillHeight ? 'min-h-[4.5rem] flex-1' : 'h-[4.5rem]'}`}
          style={{ backgroundColor: theme.bg.secondary }}
        >
          <span className="font-mono text-[0.625rem]" style={{ color: theme.text.muted }}>
            No depth
          </span>
        </div>
      ) : fillHeight ? (
        <div className="flex min-h-[4.5rem] min-w-0 flex-1 flex-col">
          {depthSvg}
        </div>
      ) : (
        depthSvg
      )}
    </div>
  );
});
