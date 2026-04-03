import { useEffect, useRef, useState } from 'react';
import { subscribeToasts, type ToastMessage, type ToastVariant } from '../../services/toastBus';
import { theme } from '../../theme';

// 0.12 opacity ≈ hex 1f (0.12 × 255 ≈ 31 = 0x1f)
const BG: Record<ToastVariant, string> = {
  success: `${theme.trade.bid}1f`,
  error:   `${theme.trade.ask}1f`,
  info:    `${theme.accent}1f`,
};

const BORDER: Record<ToastVariant, string> = {
  success: theme.trade.bid,
  error:   theme.trade.ask,
  info:    theme.accent,
};

const TEXT: Record<ToastVariant, string> = {
  success: theme.trade.bid,
  error:   theme.trade.ask,
  info:    theme.text.primary,
};

const AUTO_MS = 4200;

export function ToastStack() {
  const [items, setItems] = useState<ToastMessage[]>([]);
  const timeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const timeouts = timeoutsRef.current;
    const unsub = subscribeToasts((msg) => {
      setItems((prev) => [...prev, msg]);
      const t = window.setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.id !== msg.id));
      }, AUTO_MS);
      timeouts.push(t);
    });
    return () => {
      unsub();
      timeouts.forEach((id) => window.clearTimeout(id));
      timeouts.length = 0;
    };
  }, []);

  if (items.length === 0) return null;

  return (
    <div
      className="fixed bottom-3 right-3 z-[60] flex flex-col gap-2 max-w-[min(92vw,320px)] pointer-events-none"
      aria-live="polite"
    >
      {items.map((t) => (
        <div
          key={t.id}
          className="px-3 py-2 rounded border text-xs font-mono shadow-lg backdrop-blur-sm animate-[toast-in_0.2s_ease-out]"
          style={{
            backgroundColor: BG[t.variant],
            borderColor:     `${BORDER[t.variant]}55`,
            color:           TEXT[t.variant],
          }}
        >
          {t.title}
        </div>
      ))}
    </div>
  );
}
