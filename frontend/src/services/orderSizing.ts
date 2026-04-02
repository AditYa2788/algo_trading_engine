/**
 * Pure helpers for order quantity vs. gateway cash hold (BUY LIMIT).
 * BUY hold cost must match api_gateway: round(price * qty, 4) <= cash - held.
 */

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
