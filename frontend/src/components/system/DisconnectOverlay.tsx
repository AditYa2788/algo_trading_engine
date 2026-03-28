import { theme } from '../../theme';

export function DisconnectOverlay() {
  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center px-4"
      style={{ backgroundColor: 'rgba(11, 14, 17, 0.72)' }}
      role="status"
      aria-live="polite"
    >
      <div
        className="max-w-md text-center rounded-lg border px-5 py-4"
        style={{
          backgroundColor: theme.bg.secondary,
          borderColor:     theme.border,
        }}
      >
        <p className="text-sm font-mono font-semibold mb-1" style={{ color: theme.text.primary }}>
          Attempting to reconnect…
        </p>
        <p className="text-xs font-mono" style={{ color: theme.text.muted }}>
          Market data paused. Order entry is disabled until the WebSocket is live again.
        </p>
      </div>
    </div>
  );
}
