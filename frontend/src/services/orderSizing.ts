/**
 * Pure helpers for order quantity presets (% of buying power or sellable size).
 * BUY hold cost must match api_gateway: round(price * qty, 4) <= cash - held.
 */

export type OrderSide = 'BUY' | 'SELL';

/** Same as gateway `round(order.price * order.qty, 4)` for LIMIT hold. */
export function holdCostRounded(pricePerUnit: number, qty: number): number {
  return Math.round(pricePerUnit * qty * 10000) / 10000;
}

/** Available cash for new BUYs after holds (same idea as gateway). */
export function availableCash(cash: number, held: number): number {
  return Math.max(0, cash - held);
}

/**
 * Max qty for a BUY at `pricePerUnit` such that holdCostRounded <= available cash.
 * (Plain floor(avail/price) to 6 decimals can round up past avail — gateway rejects.)
 */
export function maxBuyQty(cash: number, held: number, pricePerUnit: number): number {
  const avail = availableCash(cash, held);
  if (!pricePerUnit || pricePerUnit <= 0 || avail <= 0) return 0;

  const hi = avail / pricePerUnit;
  if (holdCostRounded(pricePerUnit, hi) <= avail) {
    return floorQtySafe(pricePerUnit, avail, hi);
  }

  let lo = 0;
  let hi2 = hi;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi2) / 2;
    if (holdCostRounded(pricePerUnit, mid) <= avail) lo = mid;
    else hi2 = mid;
  }
  return floorQtySafe(pricePerUnit, avail, lo);
}

/** Floor to 6 decimals while keeping rounded hold cost within avail. */
function floorQtySafe(pricePerUnit: number, avail: number, qty: number): number {
  let q = Math.floor(qty * 1e6) / 1e6;
  let guard = 0;
  while (q > 0 && holdCostRounded(pricePerUnit, q) > avail && guard < 20) {
    q = Math.floor((q - 1e-7) * 1e6) / 1e6;
    guard += 1;
  }
  return Math.max(0, q);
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
    let q = Math.floor(maxQ * p * 1e6) / 1e6;
    const avail = availableCash(params.cash, params.held);
    let guard = 0;
    while (q > 0 && holdCostRounded(price, q) > avail && guard < 20) {
      q = Math.floor((q - 1e-7) * 1e6) / 1e6;
      guard += 1;
    }
    return Math.max(0, q);
  }
  const maxQ = maxSellQty(params.position);
  return Math.floor(maxQ * p * 1e6) / 1e6;
}

/**
 * Clamp BUY LIMIT qty so gateway hold round(price * qty, 4) fits available cash.
 * Use before submit when the user typed a raw quantity.
 */
export function clampBuyLimitQty(cash: number, held: number, price: number, qty: number): number {
  if (!qty || qty <= 0 || !price || price <= 0) return 0;
  let q = Math.floor(qty * 1e6) / 1e6;
  const avail = availableCash(cash, held);
  if (holdCostRounded(price, q) <= avail) return q;
  return maxBuyQty(cash, held, price);
}
