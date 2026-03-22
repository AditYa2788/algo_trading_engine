/**
 * Lightweight namespaced logger.
 *
 * Log levels
 * ----------
 * debug  – high-frequency / noisy events (every tick, every candle update).
 *          Only printed when ?debug is in the URL or VITE_LOG_DEBUG=true.
 * info   – lifecycle events (connect, candle open, chart init, etc.)
 * warn   – recoverable anomalies (malformed message, reconnect scheduled)
 * error  – hard failures
 */

const DEBUG_ENABLED =
  new URLSearchParams(window.location.search).has('debug') ||
  import.meta.env.VITE_LOG_DEBUG === 'true';

type Level = 'debug' | 'info' | 'warn' | 'error';

interface Logger {
  debug: (...args: unknown[]) => void;
  info:  (...args: unknown[]) => void;
  warn:  (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

function makeLogger(namespace: string, color: string): Logger {
  const tag   = `%c[${namespace}]`;
  const style = `color:${color};font-weight:700;font-family:monospace`;
  const ts    = () => new Date().toISOString().slice(11, 23); // HH:MM:SS.mmm

  const print = (level: Level, args: unknown[]) => {
    const line = [`${ts()} ${tag}`, style, ...args];
    switch (level) {
      case 'debug': console.debug(...line); break;
      case 'info':  console.info(...line);  break;
      case 'warn':  console.warn(...line);  break;
      case 'error': console.error(...line); break;
    }
  };

  return {
    debug: (...args) => { if (DEBUG_ENABLED) print('debug', args); },
    info:  (...args) => print('info',  args),
    warn:  (...args) => print('warn',  args),
    error: (...args) => print('error', args),
  };
}

// One logger per domain — import only what you need
export const wsLog     = makeLogger('WebSocket', '#58a6ff');  // blue
export const orderLog  = makeLogger('Order',     '#f0883e');  // orange
export const authLog   = makeLogger('Auth',      '#e3b341');  // gold
export const candleLog = makeLogger('Candle',    '#d29922');  // amber
export const chartLog  = makeLogger('Chart',     '#26a69a');  // teal
export const testLog   = makeLogger('TestMode',  '#bc8cff');  // purple
