import { useEffect, useRef, useState } from 'react';
import type { DepthEvent } from '../types/market';

export type BookFlashDir = 'up' | 'down';

/**
 * Detects per-price-level quantity changes between depth snapshots and exposes
 * a short-lived flash direction map for bid/ask row keys (`b-{price}` / `a-{price}`).
 */
export function useOrderBookFlash(depth: DepthEvent | null): Map<string, BookFlashDir> {
  const prevRef = useRef<Map<string, number>>(new Map());
  const [flashes, setFlashes] = useState<Map<string, BookFlashDir>>(() => new Map());

  useEffect(() => {
    if (!depth) return;

    const next = new Map<string, number>();
    for (const [p, q] of depth.bids) next.set(`b-${p}`, q);
    for (const [p, q] of depth.asks) next.set(`a-${p}`, q);

    const prev = prevRef.current;
    const newFlashes = new Map<string, BookFlashDir>();

    next.forEach((qty, key) => {
      if (!prev.has(key)) return;
      const oldQty = prev.get(key) as number;
      if (oldQty !== qty) newFlashes.set(key, qty > oldQty ? 'up' : 'down');
    });

    prevRef.current = next;

    if (newFlashes.size === 0) return;

    setFlashes(newFlashes);
    const t = window.setTimeout(() => setFlashes(new Map()), 380);
    return () => window.clearTimeout(t);
  }, [depth]);

  return flashes;
}
