import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { theme } from '../../theme';
import type { ActiveChartIndicator, IndicatorCatalogEntry, IndicatorKind } from '../../utils/chartIndicators';
import {
  catalogEntryForKind,
  clampIndicatorPeriod,
  filterIndicatorCatalog,
} from '../../utils/chartIndicators';

const MAX_ACTIVE = 8;

function IndicatorsIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 3v18h18" />
      <path d="M7 16l4-8 4 5 4-9" />
    </svg>
  );
}

function EyeOpenIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}

type Props = {
  activeIndicators: ActiveChartIndicator[];
  onAdd:           (kind: IndicatorKind) => void;
  onUpdatePeriod:  (id: string, period: number) => void;
  onToggleVisible: (id: string) => void;
  onRemove:        (id: string) => void;
};

const sectionBar: CSSProperties = {
  color:           theme.text.muted,
  backgroundColor: theme.bg.secondary,
  borderBottom:    `1px solid ${theme.border}`,
};

const periodInputCompact: CSSProperties = {
  width:           '3.25rem',
  boxSizing:       'border-box',
  backgroundColor: theme.bg.secondary,
  border:          `1px solid ${theme.border}`,
  color:           theme.text.primary,
  borderRadius:    '0.25rem',
  padding:         '0.25rem 0.375rem',
  fontSize:        '0.6875rem',
  fontFamily:      "'JetBrains Mono', ui-monospace, monospace",
  textAlign:       'center',
};

function ChartIndicatorsMenuInner({
  activeIndicators,
  onAdd,
  onUpdatePeriod,
  onToggleVisible,
  onRemove,
}: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => filterIndicatorCatalog(search), [search]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const el = rootRef.current;
      if (el && !el.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const summary =
    activeIndicators.length === 0
      ? 'None'
      : activeIndicators
        .filter((a) => a.visible)
        .map((a) => {
          const d = catalogEntryForKind(a.kind);
          return d ? `${d.shortLabel} ${a.period}` : a.kind;
        })
        .join(', ') || 'Off';

  const addFromCatalog = (entry: IndicatorCatalogEntry) => {
    if (activeIndicators.length >= MAX_ACTIVE) return;
    onAdd(entry.kind);
    setSearch('');
  };

  const searchStyle: CSSProperties = {
    width:           '100%',
    boxSizing:       'border-box',
    backgroundColor: theme.bg.primary,
    border:          `1px solid ${theme.border}`,
    color:           theme.text.primary,
    borderRadius:    '0.375rem',
    padding:         '0.4375rem 0.625rem',
    fontSize:        '0.75rem',
    fontFamily:      'Inter, system-ui, sans-serif',
    outline:         'none',
  };

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        className="font-ui flex items-center gap-1.5 rounded-md border px-2 py-1 text-[0.6875rem] transition-colors duration-150 md:py-1.5 md:text-xs"
        style={{
          backgroundColor: theme.bg.tertiary,
          color:             theme.text.secondary,
          borderColor:       theme.border,
          cursor:            'pointer',
          maxWidth:          '12rem',
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Indicators. ${activeIndicators.length} on chart.`}
        title={summary}
        onClick={() => setOpen((o) => !o)}
      >
        <IndicatorsIcon className="shrink-0 opacity-90" />
        <span className="hidden min-w-0 truncate sm:inline">Indicators</span>
        <span className="max-w-[4rem] truncate tabular-nums sm:max-w-[6rem]" title={summary}>
          {activeIndicators.length === 0 ? '—' : `${activeIndicators.length}`}
        </span>
        <span className="text-[0.5625rem] opacity-50" aria-hidden>
          ▾
        </span>
      </button>

      {open && (
        <div
          className="absolute left-0 top-full z-[50] mt-1.5 flex max-h-[min(70dvh,25rem)] w-[min(calc(100vw-1rem),17.5rem)] flex-col overflow-hidden rounded-md sm:left-auto sm:right-0 sm:w-[17rem]"
          style={{
            backgroundColor: theme.bg.secondary,
            border:          `1px solid ${theme.border}`,
            boxShadow:       '0 10px 36px rgba(0,0,0,0.5)',
          }}
          role="dialog"
          aria-label="Indicators"
        >
          <div className="shrink-0 px-3 py-2.5" style={{ borderBottom: `1px solid ${theme.border}` }}>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search…"
              className="font-ui w-full"
              style={searchStyle}
              autoComplete="off"
              autoCorrect="off"
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {activeIndicators.length > 0 && (
              <>
                <div className="px-3 py-1.5 font-ui text-[0.625rem] uppercase tracking-wide" style={sectionBar}>
                  Active
                </div>
                <ul>
                  {activeIndicators.map((a) => {
                    const def = catalogEntryForKind(a.kind);
                    if (!def) return null;
                    return (
                      <li
                        key={a.id}
                        className="flex items-center gap-2 border-b px-3 py-2"
                        style={{ borderColor: theme.border }}
                        title={def.label}
                      >
                        <span
                          className="w-9 shrink-0 font-mono text-[0.6875rem] font-semibold tabular-nums"
                          style={{ color: def.lineColor }}
                        >
                          {def.shortLabel}
                        </span>
                        <input
                          type="number"
                          min={def.minPeriod}
                          max={def.maxPeriod}
                          value={a.period}
                          aria-label={`${def.shortLabel} length`}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            if (Number.isNaN(v)) return;
                            onUpdatePeriod(a.id, clampIndicatorPeriod(def, v));
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="tabular-nums shrink-0"
                          style={periodInputCompact}
                        />
                        <div className="ml-auto flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            className="flex h-7 w-7 items-center justify-center rounded"
                            style={{
                              color:      theme.text.muted,
                              background: 'transparent',
                              border:     'none',
                              cursor:     'pointer',
                            }}
                            title={a.visible ? 'Hide' : 'Show'}
                            aria-label={a.visible ? 'Hide' : 'Show'}
                            onClick={() => onToggleVisible(a.id)}
                          >
                            {a.visible ? <EyeOpenIcon /> : <EyeOffIcon />}
                          </button>
                          <button
                            type="button"
                            className="flex h-7 w-7 items-center justify-center rounded font-mono text-base leading-none"
                            style={{
                              color:      theme.text.muted,
                              background: 'transparent',
                              border:     'none',
                              cursor:     'pointer',
                            }}
                            aria-label="Remove"
                            onClick={() => onRemove(a.id)}
                          >
                            ×
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            <div className="px-3 py-1.5 font-ui text-[0.625rem] uppercase tracking-wide" style={sectionBar}>
              Add
            </div>
            {activeIndicators.length >= MAX_ACTIVE && (
              <p className="border-b px-3 py-2 font-ui text-[0.6875rem]" style={{ borderColor: theme.border, color: theme.text.muted }}>
                Max {MAX_ACTIVE} — remove one to add more.
              </p>
            )}
            <ul>
              {filtered.map((entry) => (
                <li key={entry.kind} style={{ borderBottom: `1px solid ${theme.border}` }}>
                  <button
                    type="button"
                    disabled={activeIndicators.length >= MAX_ACTIVE}
                    className="font-ui flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-35"
                    style={{
                      backgroundColor: 'transparent',
                      color:           theme.text.primary,
                      cursor:          activeIndicators.length >= MAX_ACTIVE ? 'not-allowed' : 'pointer',
                    }}
                    onMouseEnter={(e) => {
                      if (activeIndicators.length < MAX_ACTIVE) {
                        e.currentTarget.style.backgroundColor = theme.bg.primary;
                      }
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'transparent';
                    }}
                    onClick={() => addFromCatalog(entry)}
                  >
                    <span
                      className="shrink-0 font-mono text-[0.625rem] font-bold tabular-nums"
                      style={{ color: entry.lineColor }}
                    >
                      {entry.shortLabel}
                    </span>
                    <span className="min-w-0 truncate text-xs leading-tight" style={{ color: theme.text.secondary }}>
                      {entry.label}
                    </span>
                  </button>
                </li>
              ))}
              {filtered.length === 0 && (
                <li className="px-3 py-5 text-center font-ui text-xs" style={{ color: theme.text.muted }}>
                  No matches.
                </li>
              )}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

export const ChartIndicatorsMenu = memo(ChartIndicatorsMenuInner);
