import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { cx } from './studio-catalog';
import { ZOOM_STEPS } from './useStudioSession';

interface StatusBarProps {
  isDesktop: boolean;
  activeToolLabel: string;
  /** Tegningens målestok, fx "1:100 · m". */
  scaleLabel?: string | null;
  page: { current: number; total: number } | null;
  zoom: number | null;
  onPageChange: (pageNumber: number) => void;
  onZoomChange: (zoom: number) => void;
  onZoomStep: (direction: 1 | -1) => void;
}

export function StatusBar({
  isDesktop,
  activeToolLabel,
  scaleLabel = null,
  page,
  zoom,
  onPageChange,
  onZoomChange,
  onZoomStep,
}: StatusBarProps): React.JSX.Element {
  const currentPage = page?.current ?? null;
  const [pageInput, setPageInput] = useState(currentPage !== null ? String(currentPage) : '');

  // Synk feltet, når siden skiftes udefra (scroll, miniaturer).
  useEffect(() => {
    setPageInput(currentPage !== null ? String(currentPage) : '');
  }, [currentPage]);

  const commitPageInput = (): void => {
    if (page === null) return;
    const value = Number.parseInt(pageInput, 10);
    if (Number.isFinite(value)) onPageChange(value);
    else setPageInput(String(page.current));
  };

  const iconButton =
    'rounded p-0.5 text-slate-500 hover:bg-slate-200 disabled:opacity-30 disabled:hover:bg-transparent dark:text-slate-400 dark:hover:bg-slate-800';

  const zoomOptions = zoom !== null && !ZOOM_STEPS.includes(zoom) ? [...ZOOM_STEPS, zoom].sort((a, b) => a - b) : ZOOM_STEPS;

  return (
    <footer className="flex h-8 shrink-0 items-center gap-4 border-t border-slate-200 bg-white px-3 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
      <span
        className={cx(
          'flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium',
          isDesktop
            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
            : 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
        )}
      >
        <Icon name={isDesktop ? 'monitor' : 'globe'} size={12} />
        {isDesktop ? 'Desktop (Electron)' : 'Browser-preview'}
      </span>

      <span className="flex items-center gap-1">
        Værktøj: <span className="font-medium text-slate-700 dark:text-slate-200">{activeToolLabel}</span>
      </span>

      {scaleLabel !== null && (
        <span className="flex items-center gap-1">
          Målestok: <span className="font-medium text-slate-700 dark:text-slate-200">{scaleLabel}</span>
        </span>
      )}

      <span className="flex-1" />

      <div className="flex items-center gap-1" aria-label="Sidenavigation">
        <button
          type="button"
          className={iconButton}
          disabled={page === null || page.current <= 1}
          onClick={() => page !== null && onPageChange(page.current - 1)}
          aria-label="Forrige side"
        >
          <Icon name="chevronLeft" size={14} />
        </button>
        <input
          type="text"
          inputMode="numeric"
          aria-label="Sidenummer"
          disabled={page === null}
          value={pageInput}
          onChange={(event) => setPageInput(event.target.value.replace(/\D/g, ''))}
          onBlur={commitPageInput}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitPageInput();
          }}
          className="w-9 rounded border border-slate-200 bg-transparent px-1 py-0 text-center tabular-nums text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
        />
        <span className="tabular-nums">/ {page?.total ?? '–'}</span>
        <button
          type="button"
          className={iconButton}
          disabled={page === null || page.current >= page.total}
          onClick={() => page !== null && onPageChange(page.current + 1)}
          aria-label="Næste side"
        >
          <Icon name="chevronRight" size={14} />
        </button>
      </div>

      <div className="flex items-center gap-1" aria-label="Zoom">
        <button type="button" className={iconButton} disabled={zoom === null} onClick={() => onZoomStep(-1)} aria-label="Zoom ud">
          <Icon name="zoomOut" size={14} />
        </button>
        <select
          aria-label="Zoomniveau"
          disabled={zoom === null}
          value={zoom ?? 1}
          onChange={(event) => onZoomChange(Number(event.target.value))}
          className="rounded border border-slate-200 bg-transparent px-1 py-0 tabular-nums text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
        >
          {zoomOptions.map((step) => (
            <option key={step} value={step}>
              {Math.round(step * 100)} %
            </option>
          ))}
        </select>
        <button type="button" className={iconButton} disabled={zoom === null} onClick={() => onZoomStep(1)} aria-label="Zoom ind">
          <Icon name="zoomIn" size={14} />
        </button>
      </div>
    </footer>
  );
}
