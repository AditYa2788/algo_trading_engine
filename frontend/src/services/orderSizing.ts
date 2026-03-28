/**
 * Pure helpers for order quantity presets (% of buying power or sellable size).
 */

export type OrderSide = 'BUY' | 'SELL';

/** Available cash for new BUYs after holds (same idea as gateway). */
export function availableCash(cash: number, held: number): number {
  return Math.max(0, cash - held);
}

/**
 * Max whole-ish qty for a BUY at `pricePerUnit` from available cash.
 */
export function maxBuyQty(cash: number, held: number, pricePerUnit: number): number {
  if (!pricePerUnit || pricePerUnit <= 0) return 0;
  const avail = availableCash(cash, held);
  return Math.floor((avail / pricePerUnit) * 1e6) / 1e6;
}

/** Max SELL qty is absolute position when long; extend later for short rules. */
export function maxSellQty(position: number): number {
  return Math.max(0, Math.abs(position));
}

/**
 * Quantity for `percent` (0–100) of max exposure.
 * BUY needs a positive `pricePerUnit` (limit price or last mark for market estimate).
 */
export function qtyFromPercent(params: {
  side: OrderSide;
  percent: number;
  cash: number;
  held: number;
  position: number;
  pricePerUnit: number | null;
}): number {
  const p = Math.min(100, Math.max(0, params.percent)) / 100;
  if (params.side === 'BUY') {
    const price = params.pricePerUnit;
    if (!price || price <= 0) return 0;
    const maxQ = maxBuyQty(params.cash, params.held, price);
    return Math.floor(maxQ * p * 1e6) / 1e6;
  }
  const maxQ = maxSellQty(params.position);
  return Math.floor(maxQ * p * 1e6) / 1e6;
}
