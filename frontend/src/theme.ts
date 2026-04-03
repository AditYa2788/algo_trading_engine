export const theme = {
  bg: {
    primary:   '#0b0e11',
    secondary: '#1e2329',
    tertiary:  '#252a34',
  },
  border: '#2b3139',
  text: {
    primary:   '#eaecef',
    secondary: '#848e9c',
    muted:     '#5e6673',
  },
  /** Bid / ask semantic (UI + chart bodies). */
  trade: {
    bid: '#0ecb81',
    ask: '#f6465d',
  },
  chart: {
    bull:      '#0ecb81',
    bear:      '#f6465d',
    wickBull:  '#0ecb81',
    wickBear:  '#f6465d',
    crosshair: '#58a6ff',
    grid:      '#1c2128',
    watermark: '#252a34',
  },
  status: {
    connected:    '#0ecb81',
    connecting:   '#d29922',
    disconnected: '#f6465d',
  },
  accent: '#58a6ff',
  /**
   * Rem-based sizes for dense trading UI (order entry, etc.).
   * Use with `fontSize` in styles or `text-[length]` in Tailwind via shared values.
   */
  font: {
    order: {
      title:    '0.75rem',    // ~12px
      label:    '0.6875rem',  // ~11px
      input:    '0.75rem',    // ~12px
      hint:     '0.625rem',   // ~10px
      buttonSm: '0.6875rem',  // ~11px
      button:   '0.8125rem',  // ~13px
      /** Collapsed Buy/Sell bar */
      bar:      '0.75rem',    // ~12px
    },
  },
} as const;

export type Theme = typeof theme;
