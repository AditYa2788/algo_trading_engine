import { memo } from 'react';
import { usePortfolioStore } from '../store/portfolioStore';
import { useMarketStore } from '../store/marketStore';
import { theme } from '../theme';

function fmt(n: number, decimals = 2): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function PortfolioWidgetInner() {
  const loaded      = usePortfolioStore((s) => s.loaded);
  const cash        = usePortfolioStore((s) => s.cash);
  const held        = usePortfolioStore((s) => s.held);
  const position    = usePortfolioStore((s) => s.position);
  const avgCost     = usePortfolioStore((s) => s.avgCost);
  const realizedPnl = usePortfolioStore((s) => s.realizedPnl);
  const lastTrade   = useMarketStore((s) => s.lastTrade);

  const markPrice   = lastTrade?.price ?? 0;
  const available   = cash - held;
  const money = (n: number) => (loaded ? `$${fmt(n)}` : '—');
  const unrealizedPnl = position !== 0
    ? (markPrice - avgCost) * position
    : 0;
  const totalPnl = realizedPnl + unrealizedPnl;

  const rows: { label: string; value: string; color: string }[] = [
    { label: 'Cash',           value: money(cash),        color: theme.text.primary },
    { label: 'Available',      value: money(available),   color: held > 0 ? theme.text.secondary : theme.text.primary },
    ...(held > 0
      ? [{ label: 'Reserved',  value: money(held),        color: '#f59e0b' }]
      : []),
    { label: 'Position',       value: loaded ? `${fmt(position, 4)}` : '—',  color: position > 0 ? theme.trade.bid : position < 0 ? theme.trade.ask : theme.text.secondary },
    { label: 'Avg Cost',       value: money(avgCost),     color: theme.text.secondary },
    { label: 'Realised P&L',   value: money(realizedPnl), color: realizedPnl >= 0 ? theme.trade.bid : theme.trade.ask },
    { label: 'Unrealised P&L', value: loaded ? `$${fmt(unrealizedPnl)}` : '—', color: unrealizedPnl >= 0 ? theme.trade.bid : theme.trade.ask },
    { label: 'Total P&L',      value: loaded ? `$${fmt(totalPnl)}` : '—',    color: totalPnl >= 0 ? theme.trade.bid : theme.trade.ask },
  ];

  return (
    <div className="flex flex-col" style={{ backgroundColor: theme.bg.secondary }}>
      <div
        className="flex items-center justify-between px-3 py-1.5 border-b"
        style={{ borderColor: theme.border }}
      >
        <span
          className="text-xs font-mono font-semibold tracking-wider uppercase"
          style={{ color: theme.text.secondary }}
        >
          Portfolio
        </span>
        {markPrice > 0 && (
          <span className="text-xs font-mono" style={{ color: theme.text.muted }}>
            Mark ${fmt(markPrice)}
          </span>
        )}
      </div>

      <div className="flex flex-col">
        {rows.map((r) => (
          <div
            key={r.label}
            className="flex items-center justify-between gap-2 px-3 py-1 border-b min-w-0"
            style={{ borderColor: theme.border }}
          >
            <span className="text-[10px] sm:text-xs font-mono shrink-0" style={{ color: theme.text.muted }}>
              {r.label}
            </span>
            <span
              className="text-[10px] sm:text-xs font-mono font-semibold tabular-nums truncate"
              style={{ color: r.color }}
            >
              {r.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export const PortfolioWidget = memo(PortfolioWidgetInner);
