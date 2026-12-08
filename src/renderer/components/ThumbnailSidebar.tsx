import { useEffect, useRef, type ReactNode } from 'react';
import type { PdfPageInfo } from '../../shared/types';
import { Icon } from './Icon';
import { cx } from './studio-catalog';
import type { PageSize } from './useStudioSession';

interface ThumbnailSidebarProps {
  pages: readonly PdfPageInfo[];
  pageSizes: readonly PageSize[];
  activePage: number;
  onSelectPage: (pageNumber: number) => void;
  onRotatePage: (pageNumber: number) => void;
  onToggleDeletePage: (pageNumber: number) => void;
  /** Kobles på pdfjs-render-enginen. Uden den vises en neutral sideflade. */
  renderThumbnail?: (pageNumber: number, widthPx: number) => ReactNode;
}

const THUMB_WIDTH = 112;

export function ThumbnailSidebar({
  pages,
  pageSizes,
  activePage,
  onSelectPage,
  onRotatePage,
  onToggleDeletePage,
  renderThumbnail,
}: ThumbnailSidebarProps): React.JSX.Element {
  const activeRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activePage]);

  return (
    <aside
      aria-label="Sideminiaturer"
      className="flex w-44 shrink-0 flex-col border-r border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/60"
    >
      <div className="flex h-11 items-center px-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        Sider · {pages.length}
      </div>
      <ol className="flex-1 space-y-3 overflow-y-auto px-3 pb-4">
        {pages.map((page) => {
          const size = pageSizes[page.pageNumber - 1] ?? { width: 595, height: 842 };
          const sideways = page.rotation === 90 || page.rotation === 270;
          const ratio = sideways ? size.width / size.height : size.height / size.width;
          const active = page.pageNumber === activePage;
          return (
            <li key={page.pageNumber} ref={active ? activeRef : undefined} className="group flex flex-col items-center gap-1">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => onSelectPage(page.pageNumber)}
                  aria-label={`Gå til side ${page.pageNumber}`}
                  aria-current={active ? 'page' : undefined}
                  style={{ width: THUMB_WIDTH, height: Math.round(THUMB_WIDTH * ratio) }}
                  className={cx(
                    'block overflow-hidden rounded-md bg-white shadow-sm ring-2 transition',
                    active ? 'ring-indigo-500' : 'ring-transparent hover:ring-slate-300 dark:hover:ring-slate-600',
                    page.isDeleted && 'opacity-30',
                  )}
                >
                  {renderThumbnail !== undefined ? (
                    renderThumbnail(page.pageNumber, THUMB_WIDTH)
                  ) : (
                    <span className="flex h-full w-full flex-col gap-1.5 p-3">
                      <span className="h-1.5 w-3/4 rounded bg-slate-200" />
                      <span className="h-1.5 w-full rounded bg-slate-100" />
                      <span className="h-1.5 w-5/6 rounded bg-slate-100" />
                      <span className="h-1.5 w-2/3 rounded bg-slate-100" />
                    </span>
                  )}
                </button>
                <div className="absolute right-1 top-1 flex gap-0.5 opacity-0 transition group-hover:opacity-100">
                  <button
                    type="button"
                    title="Rotér 90°"
                    aria-label={`Rotér side ${page.pageNumber}`}
                    onClick={() => onRotatePage(page.pageNumber)}
                    className="rounded bg-slate-900/80 p-1 text-white hover:bg-slate-900"
                  >
                    <Icon name="rotate" size={12} />
                  </button>
                  <button
                    type="button"
                    title={page.isDeleted ? 'Fortryd sletning' : 'Slet side'}
                    aria-label={page.isDeleted ? `Gendan side ${page.pageNumber}` : `Slet side ${page.pageNumber}`}
                    onClick={() => onToggleDeletePage(page.pageNumber)}
                    className="rounded bg-slate-900/80 p-1 text-white hover:bg-rose-600"
                  >
                    <Icon name={page.isDeleted ? 'undo' : 'trash'} size={12} />
                  </button>
                </div>
              </div>
              <span
                className={cx(
                  'text-xs tabular-nums',
                  active ? 'font-semibold text-indigo-600 dark:text-indigo-300' : 'text-slate-500',
                  page.isDeleted && 'line-through',
                )}
              >
                {page.pageNumber}
              </span>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
