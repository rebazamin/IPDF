/**
 * Sideminiaturer med organisering:
 *  - træk og slip for at ændre rækkefølgen (også flere sider ad gangen)
 *  - Ctrl/⌘-klik og Shift-klik for at vælge flere sider
 *  - rotér/slet enkeltvis (hover) eller for alle valgte sider
 *  - indsæt en anden PDF: knap, eller træk en PDF fra Stifinder ind mellem siderne
 *
 * Siderne vises i arrayets rækkefølge; pageNumber er sidens identitet.
 */
import { useEffect, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import type { PdfPageInfo } from '../../shared/types';
import { Icon } from './Icon';
import { cx } from './studio-catalog';
import type { PageSize } from './useStudioSession';

interface ThumbnailSidebarProps {
  pages: readonly PdfPageInfo[];
  pageSizes: readonly PageSize[];
  activePage: number;
  selectedPages: readonly number[];
  onSelectionChange: (pageNumbers: number[]) => void;
  onSelectPage: (pageNumber: number) => void;
  onRotatePages: (pageNumbers: number[]) => void;
  onToggleDeletePages: (pageNumbers: number[]) => void;
  onMovePages: (pageNumbers: number[], toIndex: number) => void;
  /** Indsæt PDF-filer (fra Stifinder) ved indeks. */
  onInsertFiles: (files: File[], atIndex: number) => void;
  /** Vælg en PDF i en dialog og indsæt den ved indeks. */
  onInsertFromDialog: (atIndex: number) => void;
  /** Kobles på pdfjs-render-enginen. Uden den vises en neutral sideflade. */
  renderThumbnail?: (pageNumber: number, widthPx: number) => ReactNode;
}

const THUMB_WIDTH = 112;
const PAGE_MIME = 'application/x-ipdf-pages';

export function ThumbnailSidebar({
  pages,
  pageSizes,
  activePage,
  selectedPages,
  onSelectionChange,
  onSelectPage,
  onRotatePages,
  onToggleDeletePages,
  onMovePages,
  onInsertFiles,
  onInsertFromDialog,
  renderThumbnail,
}: ThumbnailSidebarProps): React.JSX.Element {
  const activeRef = useRef<HTMLLIElement>(null);
  const anchor = useRef<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [draggingPages, setDraggingPages] = useState<number[]>([]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activePage]);

  const selection = selectedPages.length > 0 ? selectedPages : [activePage];
  const activeIndex = Math.max(0, pages.findIndex((p) => p.pageNumber === activePage));

  const handleClick = (event: MouseEvent<HTMLButtonElement>, page: PdfPageInfo, index: number): void => {
    if (event.shiftKey && anchor.current !== null) {
      const from = pages.findIndex((p) => p.pageNumber === anchor.current);
      const [a, b] = from < index ? [from, index] : [index, from];
      onSelectionChange(pages.slice(Math.max(0, a), b + 1).map((p) => p.pageNumber));
    } else if (event.ctrlKey || event.metaKey) {
      const set = new Set(selectedPages.length > 0 ? selectedPages : [activePage]);
      if (set.has(page.pageNumber)) set.delete(page.pageNumber);
      else set.add(page.pageNumber);
      onSelectionChange(pages.filter((p) => set.has(p.pageNumber)).map((p) => p.pageNumber));
      anchor.current = page.pageNumber;
    } else {
      onSelectionChange([]);
      anchor.current = page.pageNumber;
    }
    onSelectPage(page.pageNumber);
  };

  /** Indsætningspunkt ud fra musens position over en miniature. */
  const indexAt = (event: DragEvent<HTMLElement>, index: number): number => {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? index : index + 1;
  };
  const isPageDrag = (event: DragEvent<HTMLElement>) => Array.from(event.dataTransfer.types).includes(PAGE_MIME);
  const isFileDrag = (event: DragEvent<HTMLElement>) => Array.from(event.dataTransfer.types).includes('Files');

  const onDragOver = (event: DragEvent<HTMLElement>, index: number): void => {
    if (!isPageDrag(event) && !isFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = isPageDrag(event) ? 'move' : 'copy';
    setDropIndex(indexAt(event, index));
  };

  const onDrop = (event: DragEvent<HTMLElement>, index: number | null): void => {
    event.preventDefault();
    event.stopPropagation();
    const at = index === null ? pages.length : indexAt(event, index);
    setDropIndex(null);
    const moving = event.dataTransfer.getData(PAGE_MIME);
    if (moving) {
      const numbers = moving.split(',').map(Number).filter((n) => Number.isInteger(n));
      onMovePages(numbers, at);
    } else {
      const files = Array.from(event.dataTransfer.files).filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      if (files.length > 0) onInsertFiles(files, at);
    }
    setDraggingPages([]);
  };

  const actionButton =
    'flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800';

  return (
    <aside
      aria-label="Sideminiaturer"
      className="flex w-44 shrink-0 flex-col border-r border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/60"
    >
      <div className="flex h-11 items-center justify-between px-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        <span>Sider · {pages.length}</span>
        <button
          type="button"
          title="Indsæt sider fra en anden PDF efter den aktive side"
          aria-label="Indsæt PDF"
          onClick={() => onInsertFromDialog(activeIndex + 1)}
          className="rounded p-1 normal-case text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-100"
        >
          <Icon name="merge" size={14} />
        </button>
      </div>

      {selectedPages.length > 1 && (
        <div className="mx-2 mb-2 flex items-center justify-between rounded-md bg-indigo-50 px-1.5 py-1 dark:bg-indigo-500/10">
          <span className="pl-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300">{selectedPages.length} valgt</span>
          <div className="flex">
            <button type="button" className={actionButton} onClick={() => onRotatePages([...selectedPages])} title="Rotér valgte sider">
              <Icon name="rotate" size={12} />
            </button>
            <button type="button" className={actionButton} onClick={() => onToggleDeletePages([...selectedPages])} title="Slet/gendan valgte sider">
              <Icon name="trash" size={12} />
            </button>
            <button type="button" className={actionButton} onClick={() => onSelectionChange([])} title="Fravælg">
              <Icon name="close" size={12} />
            </button>
          </div>
        </div>
      )}

      <ol
        className="flex-1 space-y-1 overflow-y-auto px-3 pb-4"
        onDragOver={(e) => {
          if (!isPageDrag(e) && !isFileDrag(e)) return;
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={(e) => onDrop(e, null)}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDropIndex(null);
        }}
      >
        {pages.map((page, index) => {
          const size = pageSizes[page.pageNumber - 1] ?? { width: 595, height: 842 };
          const sideways = page.rotation === 90 || page.rotation === 270;
          const ratio = sideways ? size.width / size.height : size.height / size.width;
          const active = page.pageNumber === activePage;
          const selected = selectedPages.includes(page.pageNumber);
          const position = index + 1;
          return (
            <li
              key={page.pageNumber}
              ref={active ? activeRef : undefined}
              data-thumb={page.pageNumber}
              className={cx('group relative flex flex-col items-center gap-1 pt-2', draggingPages.includes(page.pageNumber) && 'opacity-40')}
              draggable
              onDragStart={(e) => {
                const numbers = selected ? selection.filter((n) => pages.some((p) => p.pageNumber === n)) : [page.pageNumber];
                e.dataTransfer.setData(PAGE_MIME, numbers.join(','));
                e.dataTransfer.effectAllowed = 'move';
                setDraggingPages(numbers);
              }}
              onDragEnd={() => {
                setDraggingPages([]);
                setDropIndex(null);
              }}
              onDragOver={(e) => onDragOver(e, index)}
              onDrop={(e) => onDrop(e, index)}
            >
              {dropIndex === index && <span aria-hidden="true" className="absolute -top-0.5 left-0 right-0 h-1 rounded bg-indigo-500" />}
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => handleClick(e, page, index)}
                  aria-label={`Gå til side ${position}`}
                  aria-current={active ? 'page' : undefined}
                  aria-pressed={selected}
                  style={{ width: THUMB_WIDTH, height: Math.round(THUMB_WIDTH * ratio) }}
                  className={cx(
                    'block overflow-hidden rounded-md bg-white shadow-sm ring-2 transition',
                    selected
                      ? 'ring-indigo-500 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-900'
                      : active
                        ? 'ring-indigo-500'
                        : 'ring-transparent hover:ring-slate-300 dark:hover:ring-slate-600',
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
                    </span>
                  )}
                </button>
                <div className="absolute right-1 top-1 flex gap-0.5 opacity-0 transition group-hover:opacity-100">
                  <button
                    type="button"
                    title="Rotér 90°"
                    aria-label={`Rotér side ${position}`}
                    onClick={() => onRotatePages([page.pageNumber])}
                    className="rounded bg-slate-900/80 p-1 text-white hover:bg-slate-900"
                  >
                    <Icon name="rotate" size={12} />
                  </button>
                  <button
                    type="button"
                    title={page.isDeleted ? 'Fortryd sletning' : 'Slet side'}
                    aria-label={page.isDeleted ? `Gendan side ${position}` : `Slet side ${position}`}
                    onClick={() => onToggleDeletePages([page.pageNumber])}
                    className="rounded bg-slate-900/80 p-1 text-white hover:bg-rose-600"
                  >
                    <Icon name={page.isDeleted ? 'undo' : 'trash'} size={12} />
                  </button>
                </div>
              </div>
              <span
                className={cx(
                  'text-xs tabular-nums',
                  active || selected ? 'font-semibold text-indigo-600 dark:text-indigo-300' : 'text-slate-500',
                  page.isDeleted && 'line-through',
                )}
              >
                {position}
              </span>
            </li>
          );
        })}
        {dropIndex === pages.length && <li aria-hidden="true" className="h-1 rounded bg-indigo-500" />}
      </ol>
      <p className="border-t border-slate-200 px-3 py-2 text-[10px] leading-snug text-slate-400 dark:border-slate-800">
        Træk for at flytte. Ctrl/Shift-klik vælger flere. Træk en PDF ind for at indsætte.
      </p>
    </aside>
  );
}
