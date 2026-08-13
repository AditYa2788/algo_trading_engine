/**
 * Single source of truth for all design tokens.
 *
 * Any value that affects visual appearance — color, size, spacing,
 * font, shadow — should live here. Components import from this file;
 * nothing is hard-coded inline.
 *
 * Call `applyThemeCSSVars()` once at app startup (see main.tsx).
 * It writes every token as a CSS custom property on <html> so that
 * plain CSS (keyframes, index.css) can reference the same values via
 * `var(--token-name)` without duplicating them.
 *
 * Tailwind v4 `@theme` block in index.css MUST stay in sync with
 * `font.size` — those static values become `text-ui-*` utility classes.
 */

// ─── Font-size scale ─────────────────────────────────────────────────────────
// Define once, reference everywhere (font.order, CSS vars, docs).
const _fontSize = {
  '2xs':  '0.5rem',     // ~8px  — decorative glyphs (dropdown carets, etc.)
  xs:     '0.5625rem',  // ~9px  — column headers, extra-small labels
  hint:   '0.625rem',   // ~10px — muted hints, secondary info
  label:  '0.6875rem',  // ~11px — row text, labels, buttons-sm
  base:   '0.75rem',    // 12px  — standard UI text (= Tailwind text-xs)
  sm:     '0.8125rem',  // ~13px — submit buttons, slightly prominent text
} as const;

export const theme = {
  // ─── Backgrounds ───────────────────────────────────────────────────────────
  // TradingView dark: chart bg → panel bg → elevated surface
  bg: {
    primary:   '#131722',  // main/chart background (darkest)
    secondary: '#1e222d',  // panels, sidebars, toolbars
    tertiary:  '#2a2e39',  // inputs, dropdowns, hover states
  },

  // ─── Borders ───────────────────────────────────────────────────────────────
  border: '#363a45',

  // ─── Text ──────────────────────────────────────────────────────────────────
  text: {
    primary:   '#d1d4dc',  // primary labels and values
    secondary: '#787b86',  // secondary / subdued text
    muted:     '#4c525e',  // disabled, placeholders
  },

  // ─── Bid / Ask ─────────────────────────────────────────────────────────────
  // TradingView's signature teal-green / red
  trade: {
    bid: '#26a69a',  // buy / bullish
    ask: '#ef5350',  // sell / bearish
  },

  // ─── Chart-specific ────────────────────────────────────────────────────────
  chart: {
    bull:      '#26a69a',
    bear:      '#ef5350',
    wickBull:  '#26a69a',
    wickBear:  '#ef5350',
    crosshair: '#9598a1',  // TradingView crosshair gray
    grid:      '#2a2e39',  // subtle grid lines (matches tertiary bg)
    watermark: '#1e222d',  // barely-visible watermark
  },

  // ─── Status ────────────────────────────────────────────────────────────────
  status: {
    connected:    '#26a69a',  // live / connected
    connecting:   '#f68d2b',  // connecting / warning (TV orange)
    disconnected: '#ef5350',  // error / disconnected
    /** Amber — used for "reserved / held" amounts in portfolio. */
    reserved:     '#f7be00',  // held margin / reserved funds
  },

  // ─── Accent ────────────────────────────────────────────────────────────────
  // TradingView brand blue
  accent: '#2962ff',

  // ─── Typography ────────────────────────────────────────────────────────────
  font: {
    /**
     * Named size scale — identical values are reflected in the
     * Tailwind `@theme` block (`text-ui-hint`, `text-ui-label`, etc.)
     * and in CSS vars (`--font-size-hint`, etc.).
     * Change a value here and it propagates everywhere.
     */
    size: _fontSize,

    /**
     * Semantic aliases for dense order-entry UI.
     * Values are taken directly from `font.size` so there is one
     * canonical number per size.
     */
    order: {
      title:    _fontSize.base,   // section headers
      label:    _fontSize.label,  // field labels, secondary buttons
      input:    _fontSize.base,   // number inputs
      hint:     _fontSize.hint,   // helper / error text
      buttonSm: _fontSize.label,  // toggle buttons (LIMIT / MARKET)
      button:   _fontSize.sm,     // primary submit button
      /** Collapsed mobile Buy / Sell bar */
      bar:      _fontSize.base,
    },

    /** Monospace stack — for numbers, code, order data. */
    family: {
      mono: "'JetBrains Mono', ui-monospace, monospace",
      /** Sans-serif stack — for labels and UI chrome. */
      ui:   "'Inter', system-ui, sans-serif",
    },
  },

  // ─── Border radius ─────────────────────────────────────────────────────────
  radius: {
    /** 4px — compact inputs, tight badges. */
    xs: '0.25rem',
    /** 6px — standard inputs, search fields. */
    sm: '0.375rem',
  },

  // ─── Shadows ───────────────────────────────────────────────────────────────
  shadow: {
    /** Floating panels, indicator menus, dropdowns. */
    dropdown: '0 4px 24px rgba(0,0,0,0.6)',
  },
} as const;

export type Theme = typeof theme;

// ─── CSS custom properties ──────────────────────────────────────────────────
/**
 * Write every design token as a CSS custom property on <html>.
 *
 * Call this once before the React tree mounts (e.g. in main.tsx).
 * Plain CSS (keyframe animations, index.css rules) can then reference
 * tokens via `var(--color-bid)` etc., keeping CSS and JS in sync
 * without duplicating values.
 */
export function applyThemeCSSVars(): void {
  const r = document.documentElement;

  // Colors
  r.style.setProperty('--color-bid',          theme.trade.bid);
  r.style.setProperty('--color-ask',          theme.trade.ask);
  r.style.setProperty('--color-accent',       theme.accent);
  r.style.setProperty('--color-connecting',   theme.status.connecting);
  r.style.setProperty('--color-bg-primary',   theme.bg.primary);

  // Font sizes
  r.style.setProperty('--font-size-2xs',   theme.font.size['2xs']);
  r.style.setProperty('--font-size-xs',    theme.font.size.xs);
  r.style.setProperty('--font-size-hint',  theme.font.size.hint);
  r.style.setProperty('--font-size-label', theme.font.size.label);
  r.style.setProperty('--font-size-base',  theme.font.size.base);
  r.style.setProperty('--font-size-sm',    theme.font.size.sm);

  // Font families
  r.style.setProperty('--font-family-mono', theme.font.family.mono);
  r.style.setProperty('--font-family-ui',   theme.font.family.ui);
}
