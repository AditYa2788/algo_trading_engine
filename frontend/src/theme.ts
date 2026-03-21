export const theme = {
  bg: {
    primary: '#0d1117',    // deepest background
    secondary: '#161b22',  // panels, cards
    tertiary: '#21262d',   // inputs, hover states
  },
  border: '#30363d',
  text: {
    primary: '#e6edf3',
    secondary: '#8b949e',
    muted: '#484f58',
  },
  chart: {
    bull: '#26a69a',       // teal green  – rising candle body
    bear: '#ef5350',       // red         – falling candle body
    wickBull: '#26a69a',
    wickBear: '#ef5350',
    crosshair: '#58a6ff',
    grid: '#1c2128',
    watermark: '#21262d',
  },
  status: {
    connected: '#3fb950',
    connecting: '#d29922',
    disconnected: '#f85149',
  },
  accent: '#58a6ff',
} as const;

export type Theme = typeof theme;
