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
} as const;

export type Theme = typeof theme;
