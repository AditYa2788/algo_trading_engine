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
  bg: {
    primary:   '#0b0e11',
    secondary: '#1e2329',
    tertiary:  '#252a34',
  },

  // ─── Borders ───────────────────────────────────────────────────────────────
  border: '#2b3139',

  // ─── Text ──────────────────────────────────────────────────────────────────
  text: {
    primary:   '#eaecef',
    secondary: '#848e9c',
    muted:     '#5e6673',
  },

  // ─── Bid / Ask ─────────────────────────────────────────────────────────────
  trade: {
    bid: '#0ecb81',
    ask: '#f6465d',
  },

  // ─── Chart-specific ────────────────────────────────────────────────────────
  chart: {
    bull:      '#0ecb81',
    bear:      '#f6465d',
    wickBull:  '#0ecb81',
    wickBear:  '#f6465d',
    crosshair: '#58a6ff',
    grid:      '#1c2128',
    watermark: '#252a34',
  },

  // ─── Status ────────────────────────────────────────────────────────────────
  status: {
    connected:    '#0ecb81',
    connecting:   '#d29922',
    disconnected: '#f6465d',
    /** Amber — used for "reserved / held" amounts in portfolio. */
    reserved:     '#f59e0b',
  },

  // ─── Accent ────────────────────────────────────────────────────────────────
  accent: '#58a6ff',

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
    dropdown: '0 10px 36px rgba(0,0,0,0.5)',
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
