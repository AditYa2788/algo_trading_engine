export const theme = {
  bg: {

    primary:   '#0b0e11',
    secondary: '#1e2329',
    tertiary:  '#252a34',


    // changed bg colors to be more distinct and less flat, with a bit more contrast for better visibility of UI elements.
    //hexcode for black background is 
    // primary: '#000000',    // deepest background
    // secondary: '#000000',  // panels, cards
    // tertiary: '#21262d',   // inputs, hover states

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


    
    // cnahged chart colors to be more vibrant and distinct for better visual differentiation between bullish and bearish candles, while maintaining a cohesive look with the overall theme.
    //bull: '#26a69a',       // teal green  – rising candle body
    // bull: '#0ECB81'  ,       //Light Green (highlight / glow / subtle text)  04B488
    // bear: '#ef5350',       // red         – falling candle body  FF5E3B
    // wickBull: '#26a69a',
    // wickBear: '#ef5350',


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
