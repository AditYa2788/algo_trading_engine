import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { OrderBook } from '../OrderBook';
import { OpenOrdersList } from '../orders/OpenOrdersList';
import { PortfolioWidget } from '../PortfolioWidget';
import { TradeTape } from '../TradeTape';
import { theme } from '../../theme';

const TABS = [
  { id: 'book', label: 'Book' },
  { id: 'tape', label: 'Trades' },
  { id: 'orders', label: 'Orders' },
  { id: 'portfolio', label: 'Port.' },
] as const;

function MobileTradingPanelsInner() {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  const syncIndexFromScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const w = el.clientWidth;
    if (w <= 0) return;
    const i = Math.round(el.scrollLeft / w);
    setActive(Math.max(0, Math.min(TABS.length - 1, i)));
  }, []);

  const scrollToPanel = useCallback((index: number) => {
    const el = scrollerRef.current;
    if (!el) return;
    const w = el.clientWidth;
    el.scrollTo({ left: w * index, behavior: 'smooth' });
    setActive(index);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    syncIndexFromScroll();
    el.addEventListener('scroll', syncIndexFromScroll, { passive: true });
    const ro = new ResizeObserver(() => syncIndexFromScroll());
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', syncIndexFromScroll);
      ro.disconnect();
    };
  }, [syncIndexFromScroll]);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg"
      style={{ backgroundColor: theme.bg.secondary }}
    >
      <div
        className="flex shrink-0 border-b"
        style={{ borderColor: theme.border }}
        role="tablist"
        aria-label="Trading panels"
      >
        {TABS.map((tab, i) => {
          const on = active === i;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={on}
              className="min-w-0 flex-1 px-1 py-2 text-[0.6875rem] font-mono font-semibold uppercase tracking-wide transition-colors sm:py-2.5 sm:text-xs"
              style={{
                color:           on ? theme.accent : theme.text.muted,
                borderBottom:    on ? `2px solid ${theme.accent}` : '2px solid transparent',
                backgroundColor: on ? theme.bg.tertiary + '40' : 'transparent',
              }}
              onClick={() => scrollToPanel(i)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div
        ref={scrollerRef}
        className="scrollbar-hide flex min-h-0 flex-1 touch-pan-x snap-x snap-mandatory overflow-x-auto overflow-y-hidden"
      >
        <section
          className="flex h-full min-h-0 w-full min-w-full shrink-0 snap-start snap-always flex-col overflow-hidden"
          aria-label="Order book"
        >
          <OrderBook />
        </section>
        <section
          className="flex h-full min-h-0 w-full min-w-full shrink-0 snap-start snap-always flex-col overflow-hidden"
          aria-label="Time and sales tape"
        >
          <TradeTape />
        </section>
        <section
          className="flex h-full min-h-0 w-full min-w-full shrink-0 snap-start snap-always flex-col overflow-hidden"
          aria-label="Open orders"
        >
          <OpenOrdersList />
        </section>
        <section
          className="flex h-full min-h-0 w-full min-w-full shrink-0 snap-start snap-always flex-col overflow-hidden overflow-y-auto"
          aria-label="Portfolio"
        >
          <PortfolioWidget />
        </section>
      </div>
    </div>
  );
}

export const MobileTradingPanels = memo(MobileTradingPanelsInner);
