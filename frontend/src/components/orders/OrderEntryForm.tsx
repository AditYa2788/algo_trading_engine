import { memo, useState, type CSSProperties } from 'react';
import { useOrderStore, type OrderSide, type OrderType } from '../../store/orderStore';
import { useMarketStore } from '../../store/marketStore';
import { usePortfolioStore } from '../../store/portfolioStore';
import { theme } from '../../theme';
import { isTradingLive } from '../../services/tradingGuards';
import { clampBuyLimitQty, qtyFromPercent } from '../../services/orderSizing';

const PRESETS = [25, 50, 75, 100] as const;

function OrderEntryFormInner() {
  const placing     = useOrderStore((s) => s.placing);
  const placeError  = useOrderStore((s) => s.placeError);
  const placeOrder  = useOrderStore((s) => s.placeOrder);
  const lastTrade   = useMarketStore((s) => s.lastTrade);
  const status      = useMarketStore((s) => s.status);
  const testMode    = useMarketStore((s) => s.testMode);
  const cash        = usePortfolioStore((s) => s.cash);
  const held        = usePortfolioStore((s) => s.held);
  const position    = usePortfolioStore((s) => s.position);

  const [side, setSide]           = useState<OrderSide>('BUY');
  const [orderType, setOrderType] = useState<OrderType>('LIMIT');
  const [priceStr, setPriceStr]   = useState('');
  const [qtyStr, setQtyStr]       = useState('');

  const live    = isTradingLive(status, testMode);
  const isBuy   = side === 'BUY';
  const symbol  = import.meta.env.VITE_SYMBOL ?? 'SYNTH';

  const limitPrice = parseFloat(priceStr);
  const priceForSizing =
    orderType === 'LIMIT' && limitPrice > 0
      ? limitPrice
      : lastTrade && lastTrade.price > 0
        ? lastTrade.price
        : null;

  const applyPercent = (pct: number) => {
    const q = qtyFromPercent({
      side,
      percent: pct,
      cash,
      held,
      position,
      pricePerUnit: priceForSizing,
    });
    if (q > 0) setQtyStr(String(q));
  };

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
    }
  };

  const fillMarketPrice = () => {
    if (lastTrade) setPriceStr(lastTrade.price.toFixed(2));
  };

  const inputStyle: CSSProperties = {
    backgroundColor: theme.bg.primary,
    border:          `1px solid ${theme.border}`,
    color:           theme.text.primary,
    borderRadius:    4,
    padding:         '4px 8px',
    fontFamily:      "'JetBrains Mono', ui-monospace, monospace",
    fontSize:        12,
    width:           '100%',
    outline:         'none',
  };

  const submitDisabled = placing || !live;
  const inputsLocked    = !live;

  return (
    <div
      className="flex flex-col h-full min-h-0 overflow-y-auto"
      style={{ backgroundColor: theme.bg.secondary }}
    >
      <div
        className="flex items-center justify-between px-3 py-2 shrink-0 border-b"
        style={{ borderColor: theme.border }}
      >
        <span
          className="text-xs font-mono font-semibold tracking-wider uppercase font-ui"
          style={{ color: theme.text.secondary }}
        >
          Place order
        </span>
        <span className="text-xs font-mono tabular-nums" style={{ color: theme.text.muted }}>
          {symbol}/USD
        </span>
      </div>

      <div className="shrink-0 px-3 py-2 flex flex-col gap-2">
        <div className="flex rounded overflow-hidden border" style={{ borderColor: theme.border }}>
          {(['BUY', 'SELL'] as OrderSide[]).map((s) => {
            const active = side === s;
            const col    = s === 'BUY' ? theme.trade.bid : theme.trade.ask;
            return (
              <button
                key={s}
                type="button"
                onClick={() => setSide(s)}
                disabled={inputsLocked}
                className="flex-1 py-1.5 text-xs font-mono font-bold transition-colors font-ui"
                style={{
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

        <div className="flex gap-1">
          {(['LIMIT', 'MARKET'] as OrderType[]).map((t) => {
            const active = orderType === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setOrderType(t)}
                disabled={inputsLocked}
                className="flex-1 py-0.5 text-xs font-mono rounded transition-colors font-ui"
                style={{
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

        {orderType === 'LIMIT' && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-mono font-ui" style={{ color: theme.text.muted }}>
                Price
              </label>
              {lastTrade && (
                <button
                  type="button"
                  onClick={fillMarketPrice}
                  disabled={inputsLocked}
                  className="text-xs font-mono tabular-nums"
                  style={{
                    color:   theme.accent,
                    cursor:  inputsLocked ? 'not-allowed' : 'pointer',
                    background: 'none',
                    border: 'none',
                    opacity: inputsLocked ? 0.45 : 1,
                  }}
                >
                  Mid ${lastTrade.price.toFixed(2)}
                </button>
              )}
            </div>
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
          </div>
        )}

        <div className="flex flex-col gap-1">
          <label className="text-xs font-mono font-ui" style={{ color: theme.text.muted }}>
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

        <div className="flex flex-wrap gap-1">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => applyPercent(p)}
              disabled={inputsLocked || (side === 'BUY' && !priceForSizing)}
              className="flex-1 min-w-[3rem] py-0.5 text-[10px] font-mono rounded transition-colors tabular-nums"
              style={{
                backgroundColor: theme.bg.tertiary,
                color:           theme.text.secondary,
                border:          `1px solid ${theme.border}`,
                cursor:
                  inputsLocked || (side === 'BUY' && !priceForSizing) ? 'not-allowed' : 'pointer',
                opacity:
                  inputsLocked || (side === 'BUY' && !priceForSizing) ? 0.45 : 1,
              }}
            >
              {p}%
            </button>
          ))}
        </div>

        {!live && (
          <span className="text-[10px] font-mono" style={{ color: theme.status.connecting }}>
            Connect to place orders.
          </span>
        )}

        {placeError && (
          <span className="text-xs font-mono break-words" style={{ color: theme.trade.ask }}>
            {placeError}
          </span>
        )}

        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitDisabled}
          className="w-full py-2 text-sm font-mono font-bold rounded transition-colors font-ui"
          style={{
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
    </div>
  );
}

export const OrderEntryForm = memo(OrderEntryFormInner);
