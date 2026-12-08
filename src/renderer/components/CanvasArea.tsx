import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import type { PdfPageInfo, ToolType } from '../../shared/types';
import { Icon } from './Icon';
import { cx } from './studio-catalog';
import type { PageSize } from './useStudioSession';

export interface CanvasDocument {
  id: string;
  fileName: string;
  pages: readonly PdfPageInfo[];
  pageSizes: readonly PageSize[];
  zoom: number;
  activePage: number;
}

interface CanvasAreaProps {
  document: CanvasDocument | null;
  activeTool: ToolType;
  isDesktop: boolean;
  onOpen: () => void;
  onDropFiles: (files: File[]) => void;
  onSelectPage: (pageNumber: number) => void;
  /** Kaldes én gang pr. nyt dokument med en zoom, der passer til lærredets bredde. */
  onFitZoom?: (zoom: number) => void;
  showGrid: boolean;
  showRulers: boolean;
  /** Kobles på pdfjs-render-enginen (canvas + annotationslag). */
  renderPage?: (pageNumber: number, widthPx: number, heightPx: number) => ReactNode;
  /** Svævende elementer (dock m.m.) lægges oven på lærredet. */
  children?: ReactNode;
}

/** 1 PDF-punkt = 96/72 CSS-pixel ved 100 % zoom. */
const PT_TO_PX = 96 / 72;
/** 1 cm = 72 / 2,54 PDF-punkter. */
const CM_TO_PT = 72 / 2.54;

const RULER_SIZE = 16;

/** Linealer i centimeter langs sidens top og venstre kant (uden for siden). */
function PageRulers({ widthPx, heightPx, cmPx }: { widthPx: number; heightPx: number; cmPx: number }): React.JSX.Element {
  const ticks = (direction: 'right' | 'bottom'): string =>
    `repeating-linear-gradient(to ${direction}, rgba(100,116,139,0.9) 0 1px, transparent 1px ${cmPx}px), ` +
    `repeating-linear-gradient(to ${direction}, rgba(100,116,139,0.45) 0 1px, transparent 1px ${cmPx / 2}px)`;
  const labelEvery = cmPx < 18 ? 5 : cmPx < 30 ? 2 : 1;
  const labels = (lengthPx: number): number[] =>
    Array.from({ length: Math.floor(lengthPx / cmPx) + 1 }, (_, index) => index).filter(
      (cm) => cm > 0 && cm % labelEvery === 0,
    );
  const rulerClass =
    'pointer-events-none absolute overflow-hidden bg-slate-50 text-[9px] leading-none text-slate-500 dark:bg-slate-800 dark:text-slate-400';

  return (
    <>
      <div
        aria-hidden="true"
        className={rulerClass}
        style={{
          left: 0,
          top: -RULER_SIZE - 4,
          width: widthPx,
          height: RULER_SIZE,
          backgroundImage: ticks('right'),
          backgroundSize: `100% ${RULER_SIZE / 2}px, 100% ${RULER_SIZE / 4}px`,
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'bottom, bottom',
        }}
      >
        {labels(widthPx).map((cm) => (
          <span key={cm} className="absolute top-0.5" style={{ left: cm * cmPx + 2 }}>
            {cm}
          </span>
        ))}
      </div>
      <div
        aria-hidden="true"
        className={rulerClass}
        style={{
          top: 0,
          left: -RULER_SIZE - 4,
          width: RULER_SIZE,
          height: heightPx,
          backgroundImage: ticks('bottom'),
          backgroundSize: `${RULER_SIZE / 2}px 100%, ${RULER_SIZE / 4}px 100%`,
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'right, right',
        }}
      >
        {labels(heightPx).map((cm) => (
          <span key={cm} className="absolute left-0.5" style={{ top: cm * cmPx + 2 }}>
            {cm}
          </span>
        ))}
      </div>
    </>
  );
}

const TOOL_CURSOR: Readonly<Record<ToolType, string>> = {
  select: 'cursor-default',
  text: 'cursor-text',
  highlight: 'cursor-text',
  draw: 'cursor-crosshair',
  signature: 'cursor-crosshair',
  image: 'cursor-copy',
  redact: 'cursor-crosshair',
  'form-text': 'cursor-crosshair',
  'form-checkbox': 'cursor-crosshair',
};

export function CanvasArea({
  document,
  activeTool,
  isDesktop,
  onOpen,
  onDropFiles,
  onSelectPage,
  onFitZoom,
  showGrid,
  showRulers,
  renderPage,
  children,
}: CanvasAreaProps): React.JSX.Element {
  const [dragging, setDragging] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const observedPage = useRef<number | null>(null);
  const onSelectPageRef = useRef(onSelectPage);
  onSelectPageRef.current = onSelectPage;

  const documentId = document?.id ?? null;
  const activePage = document?.activePage ?? 1;

  // Opdater aktiv side, mens brugeren scroller.
  useEffect(() => {
    const root = scrollRef.current;
    if (root === null || documentId === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        const pageNumber = Number(visible?.target.getAttribute('data-page'));
        if (Number.isInteger(pageNumber) && pageNumber > 0) {
          observedPage.current = pageNumber;
          onSelectPageRef.current(pageNumber);
        }
      },
      { root, threshold: [0.5, 0.75] },
    );
    pageRefs.current.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [documentId, document?.pages.length]);

  const fitZoomRef = useRef(onFitZoom);
  fitZoomRef.current = onFitZoom;
  const widestPagePt = document?.pageSizes.reduce((max, size) => Math.max(max, size.width), 0) ?? 0;

  // Nyt dokument: start øverst uden at scrolle, og tilpas zoom til bredden.
  useEffect(() => {
    observedPage.current = activePage;
    const root = scrollRef.current;
    if (root === null || widestPagePt <= 0) return;
    const available = root.clientWidth - 80;
    const fit = Math.min(1.5, Math.max(0.25, available / (widestPagePt * PT_TO_PX)));
    fitZoomRef.current?.(Math.floor(fit * 20) / 20);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- kun ved dokumentskift
  }, [documentId]);

  // Scroll til siden, når den vælges udefra (miniature, statuslinje).
  useEffect(() => {
    if (observedPage.current === activePage) return;
    pageRefs.current.get(activePage)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [activePage]);

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) onDropFiles(files);
  };

  const dragHandlers = {
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      if (Array.from(event.dataTransfer.types).includes('Files')) {
        event.preventDefault();
        setDragging(true);
      }
    },
    onDragLeave: (event: DragEvent<HTMLDivElement>) => {
      if (event.currentTarget === event.target) setDragging(false);
    },
    onDrop: handleDrop,
  };

  return (
    <section
      aria-label="Dokument"
      className="relative flex min-w-0 flex-1 flex-col bg-slate-100 dark:bg-slate-900"
      {...dragHandlers}
    >
      {document === null ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <div
            className={cx(
              'flex w-full max-w-lg flex-col items-center gap-4 rounded-2xl border-2 border-dashed px-8 py-14 text-center transition-colors',
              dragging
                ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-500/10'
                : 'border-slate-300 bg-white/60 dark:border-slate-700 dark:bg-slate-950/40',
            )}
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-indigo-500 text-white shadow-lg">
              <Icon name="upload" size={26} />
            </span>
            <div>
              <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Åbn et dokument</h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Slip PDF-filer her, eller vælg en fil fra {isDesktop ? 'computeren' : 'din enhed'}.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpen}
              className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-500"
            >
              <Icon name="folderOpen" size={16} /> Åbn PDF
            </button>
          </div>
        </div>
      ) : (
        <div
          ref={scrollRef}
          className={cx('flex-1 overflow-auto', TOOL_CURSOR[activeTool])}
          tabIndex={-1}
        >
          <div className={cx('flex min-w-max flex-col items-center px-10 pb-32', showRulers ? 'gap-10 pt-12' : 'gap-6 pt-8')}>
            {document.pages.map((page) => {
              const cmPx = CM_TO_PT * PT_TO_PX * document.zoom;
              const size = document.pageSizes[page.pageNumber - 1] ?? { width: 595, height: 842 };
              const sideways = page.rotation === 90 || page.rotation === 270;
              const widthPx = Math.round((sideways ? size.height : size.width) * PT_TO_PX * document.zoom);
              const heightPx = Math.round((sideways ? size.width : size.height) * PT_TO_PX * document.zoom);
              const active = page.pageNumber === document.activePage;
              return (
                <div
                  key={page.pageNumber}
                  data-page={page.pageNumber}
                  ref={(element) => {
                    if (element === null) pageRefs.current.delete(page.pageNumber);
                    else pageRefs.current.set(page.pageNumber, element);
                  }}
                  style={{ width: widthPx, height: heightPx }}
                  className={cx('relative shrink-0', showRulers ? 'scroll-mt-10' : 'scroll-mt-6')}
                >
                  {showRulers && <PageRulers widthPx={widthPx} heightPx={heightPx} cmPx={cmPx} />}
                  <div
                    onPointerDown={() => {
                      observedPage.current = page.pageNumber;
                      onSelectPage(page.pageNumber);
                    }}
                    className={cx(
                      'relative h-full w-full overflow-hidden bg-white shadow-md ring-1 transition-shadow',
                      active ? 'shadow-lg ring-indigo-400/70' : 'ring-slate-900/5',
                    )}
                  >
                    {renderPage !== undefined ? (
                      renderPage(page.pageNumber, widthPx, heightPx)
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-sm text-slate-300">
                        Side {page.pageNumber}
                      </div>
                    )}
                    {showGrid && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0"
                        style={{
                          backgroundImage:
                            'linear-gradient(to right, rgba(99,102,241,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(99,102,241,0.18) 1px, transparent 1px)',
                          backgroundSize: `${cmPx}px ${cmPx}px`,
                        }}
                      />
                    )}
                    {page.isDeleted && (
                      <div className="absolute inset-0 flex items-center justify-center bg-white/80 text-sm font-medium text-rose-600">
                        Markeret til sletning
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {dragging && document !== null && (
        <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-emerald-400 bg-emerald-500/10 text-sm font-medium text-emerald-700 dark:text-emerald-300">
          Slip for at åbne i en ny fane
        </div>
      )}

      {children}
    </section>
  );
}
