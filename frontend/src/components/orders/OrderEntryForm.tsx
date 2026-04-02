import { memo, useEffect, useState, type CSSProperties } from 'react';
import { useOrderStore, type OrderSide, type OrderType } from '../../store/orderStore';
import { useMarketStore } from '../../store/marketStore';
import { usePortfolioStore } from '../../store/portfolioStore';
import { theme } from '../../theme';
import { isTradingLive } from '../../services/tradingGuards';
import { clampBuyLimitQty } from '../../services/orderSizing';
import { useMediaQuery } from '../../hooks/useMediaQuery';

const fo = theme.font.order;

/** Matches padded input row height so LIMIT vs MARKET does not shift layout. */
const PRICE_BLOCK_H = 38;

function OrderEntryFormInner() {
  const placing     = useOrderStore((s) => s.placing);
  const placeError  = useOrderStore((s) => s.placeError);
  const placeOrder  = useOrderStore((s) => s.placeOrder);
  const lastTrade   = useMarketStore((s) => s.lastTrade);
  const status      = useMarketStore((s) => s.status);
  const testMode    = useMarketStore((s) => s.testMode);
  const cash = usePortfolioStore((s) => s.cash);
  const held = usePortfolioStore((s) => s.held);

  const isDesktop = useMediaQuery('(min-width: 1280px)');
  const [sheetOpen, setSheetOpen] = useState(false);

  const [side, setSide]           = useState<OrderSide>('BUY');
  const [orderType, setOrderType] = useState<OrderType>('LIMIT');
  const [priceStr, setPriceStr]   = useState('');
  const [qtyStr, setQtyStr]       = useState('');

  const live    = isTradingLive(status, testMode);
  const isBuy   = side === 'BUY';
  const symbol  = import.meta.env.VITE_SYMBOL ?? 'SYNTH';

  useEffect(() => {
    if (isDesktop || !sheetOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isDesktop, sheetOpen]);

  useEffect(() => {
    if (isDesktop || !sheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheetOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isDesktop, sheetOpen]);

  const handleSubmit = async () => {
    let qty = parseFloat(qtyStr);
    if (!qty || qty <= 0) return;

    let ok = false;
    if (orderType === 'LIMIT') {
      const price = parseFloat(priceStr);
      if (!price || price <= 0) return;
      if (side === 'BUY') {
        qty = clampBuyLimitQty(cash, held, price, qty);
        if (!qty || qty <= 0) return;
      }
      ok = await placeOrder({ side, type: 'LIMIT', price, qty });
    } else {
      ok = await placeOrder({ side, type: 'MARKET', qty });
    }

    if (ok) {
      setPriceStr('');
      setQtyStr('');
      if (!isDesktop) setSheetOpen(false);
    }
  };

  const fillMarketPrice = () => {
    if (lastTrade) setPriceStr(lastTrade.price.toFixed(2));
  };

  const openSheet = (s: OrderSide) => {
    setSide(s);
    setSheetOpen(true);
  };

  const closeSheet = () => setSheetOpen(false);

  const inputStyle: CSSProperties = {
    backgroundColor: theme.bg.primary,
    border:          `1px solid ${theme.border}`,
    color:           theme.text.primary,
    borderRadius:    4,
    padding:         '6px 8px',
    fontFamily:      "'JetBrains Mono', ui-monospace, monospace",
    fontSize:        fo.input,
    width:           '100%',
    outline:         'none',
    minHeight:       PRICE_BLOCK_H,
    boxSizing:       'border-box',
  };

  const submitDisabled = placing || !live;
  const inputsLocked    = !live;

  const priceRow = (
    <div className="flex shrink-0 flex-col gap-1" style={{ minHeight: 62 }}>
      <div className="flex items-center justify-between">
        <label className="font-mono font-ui" style={{ color: theme.text.muted, fontSize: fo.label }}>
          Price
        </label>
        {orderType === 'LIMIT' && lastTrade ? (
          <button
            type="button"
            onClick={fillMarketPrice}
            disabled={inputsLocked}
            className="font-mono tabular-nums"
            style={{
              fontSize:   fo.label,
              color:      theme.accent,
              cursor:     inputsLocked ? 'not-allowed' : 'pointer',
              background: 'none',
              border:     'none',
              opacity:    inputsLocked ? 0.45 : 1,
            }}
          >
            Mid ${lastTrade.price.toFixed(2)}
          </button>
        ) : (
          <span className="inline-block min-w-[4rem]" aria-hidden />
        )}
      </div>
      {orderType === 'LIMIT' ? (
        <input
          type="number"
          min="0"
          step="0.01"
          placeholder="0.00"
          value={priceStr}
          onChange={(e) => setPriceStr(e.target.value)}
          style={inputStyle}
          className="tabular-nums"
          disabled={inputsLocked}
        />
      ) : (
        <div
          className="flex items-center rounded border px-2 font-mono tabular-nums"
          style={{
            borderColor:     theme.border,
            backgroundColor: theme.bg.primary,
            color:           theme.text.muted,
            fontSize:        fo.input,
            minHeight:       PRICE_BLOCK_H,
            boxSizing:       'border-box',
          }}
        >
          Market
        </div>
      )}
    </div>
  );

  const formBody = (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 py-2 sm:px-3">
      {isDesktop && (
        <div className="flex overflow-hidden rounded border" style={{ borderColor: theme.border }}>
          {(['BUY', 'SELL'] as OrderSide[]).map((s) => {
            const active = side === s;
            const col    = s === 'BUY' ? theme.trade.bid : theme.trade.ask;
            return (
              <button
                key={s}
                type="button"
                onClick={() => setSide(s)}
                disabled={inputsLocked}
                className="flex-1 py-1.5 font-mono font-bold transition-colors font-ui"
                style={{
                  fontSize:        fo.buttonSm,
                  backgroundColor: active ? col + '28' : 'transparent',
                  color:           active ? col : theme.text.muted,
                  borderBottom:    active ? `2px solid ${col}` : '2px solid transparent',
                  cursor:          inputsLocked ? 'not-allowed' : 'pointer',
                  opacity:         inputsLocked ? 0.55 : 1,
                }}
              >
                {s}
              </button>
            );
          })}
        </div>
      )}

      <div className="flex gap-1">
        {(['LIMIT', 'MARKET'] as OrderType[]).map((t) => {
          const active = orderType === t;
          return (
            <button
              key={t}
              type="button"
              onClick={() => setOrderType(t)}
              disabled={inputsLocked}
              className="flex-1 rounded py-0.5 font-mono transition-colors font-ui"
              style={{
                fontSize:        fo.buttonSm,
                backgroundColor: active ? theme.bg.tertiary : 'transparent',
                color:           active ? theme.text.primary : theme.text.muted,
                border:          `1px solid ${active ? theme.border : 'transparent'}`,
                cursor:          inputsLocked ? 'not-allowed' : 'pointer',
                opacity:         inputsLocked ? 0.55 : 1,
              }}
            >
              {t}
            </button>
          );
        })}
      </div>

      {priceRow}

      <div className="flex flex-col gap-1">
        <label className="font-mono font-ui" style={{ color: theme.text.muted, fontSize: fo.label }}>
          Quantity
        </label>
        <input
          type="number"
          min="0"
          step="1"
          placeholder="0"
          value={qtyStr}
          onChange={(e) => setQtyStr(e.target.value)}
          style={inputStyle}
          className="tabular-nums"
          disabled={inputsLocked}
        />
      </div>

      {!live && (
        <span className="font-mono" style={{ color: theme.status.connecting, fontSize: fo.hint }}>
          Connect to place orders.
        </span>
      )}

      {placeError && (
        <span className="break-words font-mono" style={{ color: theme.trade.ask, fontSize: fo.label }}>
          {placeError}
        </span>
      )}

      <button
        type="button"
        onClick={handleSubmit}
        disabled={submitDisabled}
        className="mt-1 w-full rounded py-2 font-mono font-bold transition-colors font-ui"
        style={{
          fontSize:        fo.button,
          backgroundColor: isBuy
            ? (submitDisabled ? theme.trade.bid + '40' : theme.trade.bid + '28')
            : (submitDisabled ? theme.trade.ask + '40' : theme.trade.ask + '28'),
          color:           isBuy ? theme.trade.bid : theme.trade.ask,
          border:          `1px solid ${isBuy ? theme.trade.bid : theme.trade.ask}`,
          cursor:          submitDisabled ? 'not-allowed' : 'pointer',
          opacity:         submitDisabled ? 0.55 : 1,
        }}
      >
        {placing ? 'Placing…' : `${side} ${symbol}`}
      </button>
    </div>
  );

  /* ── Desktop: full panel in flow ── */
  if (isDesktop) {
    return (
      <div
        className="flex max-h-[min(72dvh,520px)] min-h-0 flex-col overflow-hidden"
        style={{ backgroundColor: theme.bg.secondary }}
      >
        <div
          className="flex shrink-0 items-center justify-between border-b px-2 py-1.5 sm:px-3 sm:py-2"
          style={{ borderColor: theme.border }}
        >
          <span
            className="font-mono font-semibold uppercase tracking-wider font-ui"
            style={{ color: theme.text.secondary, fontSize: fo.title }}
          >
            Place order
          </span>
          <span className="font-mono tabular-nums" style={{ color: theme.text.muted, fontSize: fo.label }}>
            {symbol}/USD
          </span>
        </div>
        {formBody}
      </div>
    );
  }

  /* ── Mobile: collapsed buy/sell bar ── */
  if (!sheetOpen) {
    return (
      <div
        className="flex min-h-0 flex-col overflow-hidden"
        style={{ backgroundColor: theme.bg.secondary }}
      >
        <div
          className="flex shrink-0 gap-1.5 px-2 py-1.5 sm:px-3 sm:py-2"
          style={{ borderTop: `1px solid ${theme.border}` }}
        >
          <button
            type="button"
            onClick={() => openSheet('BUY')}
            disabled={inputsLocked}
            className="min-h-[36px] flex-1 rounded font-mono font-bold transition-opacity font-ui"
            style={{
              fontSize:        fo.bar,
              backgroundColor: inputsLocked ? theme.trade.bid + '25' : theme.trade.bid + '18',
              color:           theme.trade.bid,
              border:          `1px solid ${theme.trade.bid}55`,
              cursor:          inputsLocked ? 'not-allowed' : 'pointer',
              opacity:         inputsLocked ? 0.5 : 1,
            }}
          >
            Buy
          </button>
          <button
            type="button"
            onClick={() => openSheet('SELL')}
            disabled={inputsLocked}
            className="min-h-[36px] flex-1 rounded font-mono font-bold transition-opacity font-ui"
            style={{
              fontSize:        fo.bar,
              backgroundColor: inputsLocked ? theme.trade.ask + '25' : theme.trade.ask + '18',
              color:           theme.trade.ask,
              border:          `1px solid ${theme.trade.ask}55`,
              cursor:          inputsLocked ? 'not-allowed' : 'pointer',
              opacity:         inputsLocked ? 0.5 : 1,
            }}
          >
            Sell
          </button>
        </div>
      </div>
    );
  }

  /* ── Mobile: overlay + sheet (no duplicate Buy/Sell; fixed sheet height) ── */
  return (
    <>
      <div
        className="fixed inset-0 z-[55]"
        style={{ backgroundColor: 'rgba(0, 0, 0, 0.9)' }}
        aria-hidden
        onClick={closeSheet}
        role="presentation"
      />

      <div
        className="fixed bottom-0 left-0 right-0 z-[56] flex max-h-[min(72dvh,560px)] min-h-[min(420px,65dvh)] flex-col overflow-hidden rounded-t-xl border shadow-2xl sm:left-2 sm:right-2 sm:max-w-lg sm:mx-auto"
        style={{
          backgroundColor: theme.bg.secondary,
          borderColor:     theme.border,
        }}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex shrink-0 items-center border-b px-2 py-2 sm:px-3"
          style={{ borderColor: theme.border }}
        >
          <button
            type="button"
            className="w-20 shrink-0 rounded py-1 text-left font-mono font-ui"
            style={{ color: theme.accent, fontSize: fo.label }}
            onClick={closeSheet}
          >
            ← Back
          </button>
          <span
            className="min-w-0 flex-1 text-center font-mono font-semibold uppercase tracking-wider font-ui"
            style={{ color: isBuy ? theme.trade.bid : theme.trade.ask, fontSize: fo.title }}
          >
            {side} {symbol}
          </span>
          <span className="w-20 shrink-0" aria-hidden />
        </div>

        <div className="flex min-h-0 flex-1 flex-col">{formBody}</div>
      </div>
    </>
  );
}

export const OrderEntryForm = memo(OrderEntryFormInner);
