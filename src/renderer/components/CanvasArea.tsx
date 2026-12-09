import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { PAPER_SCALE, type DrawingScale, type PdfPageInfo, type ToolType } from '../../shared/types';
import { rulerDivision, rulerNumber } from '../engines/measure';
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
  /** Zoom med Shift/Ctrl + scrollhjul (eller knib på touchpad) omkring musen. */
  onZoomTo?: (zoom: number) => void;
  showRulers: boolean;
  /** Tegningens målestok – styrer linealernes inddeling. */
  scale?: DrawingScale;
  /** Kaldes, når en hjælpelinje trækkes fra en lineal og slippes på en side (brøkdel 0–1 af den viste side). */
  onCreateGuide?: (pageNumber: number, orientation: GuideOrientation, fraction: number) => void;
  /** Kobles på pdfjs-render-enginen (canvas + annotationslag). */
  renderPage?: (pageNumber: number, widthPx: number, heightPx: number) => ReactNode;
  /** Svævende elementer (dock m.m.) lægges oven på lærredet. */
  children?: ReactNode;
}

/** 1 PDF-punkt = 96/72 CSS-pixel ved 100 % zoom. */
const PT_TO_PX = 96 / 72;

const RULER_SIZE = 18;

export type GuideOrientation = 'horizontal' | 'vertical';

interface PageRulersProps {
  widthPx: number;
  heightPx: number;
  scale: DrawingScale;
  pxPerPt: number;
  onStartGuide: (orientation: GuideOrientation, event: ReactPointerEvent<HTMLDivElement>) => void;
}

/**
 * Linealer langs sidens top og venstre kant i tegningens virkelige mål
 * (målestok fra dokumentet). Træk fra en lineal ind på siden for at lave en hjælpelinje.
 */
function PageRulers({ widthPx, heightPx, scale, pxPerPt, onStartGuide }: PageRulersProps): React.JSX.Element {
  const division = rulerDivision(scale, pxPerPt);
  const majorPx = division.majorPt * pxPerPt;
  const minorPx = division.minorPt * pxPerPt;
  const ticks = (direction: 'right' | 'bottom'): string =>
    `repeating-linear-gradient(to ${direction}, rgba(100,116,139,0.95) 0 1px, transparent 1px ${majorPx}px), ` +
    `repeating-linear-gradient(to ${direction}, rgba(100,116,139,0.5) 0 1px, transparent 1px ${minorPx}px)`;
  const labels = (lengthPx: number): number[] =>
    Array.from({ length: Math.floor(lengthPx / majorPx) + 1 }, (_, index) => index).filter((i) => i > 0);
  const rulerClass =
    'absolute select-none overflow-hidden bg-slate-50 text-[9px] leading-none text-slate-500 dark:bg-slate-800 dark:text-slate-400';
  const title = (orientation: GuideOrientation) =>
    `Lineal i ${scale.unit} (${scale.label}). Træk ind på siden for en ${orientation === 'horizontal' ? 'vandret' : 'lodret'} hjælpelinje.`;

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute flex items-center justify-center rounded-sm bg-slate-200 text-[9px] font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-300"
        style={{ left: -RULER_SIZE - 4, top: -RULER_SIZE - 4, width: RULER_SIZE, height: RULER_SIZE }}
      >
        {scale.unit}
      </div>
      <div
        data-ruler="top"
        title={title('horizontal')}
        className={rulerClass}
        onPointerDown={(e) => onStartGuide('horizontal', e)}
        style={{
          left: 0,
          top: -RULER_SIZE - 4,
          width: widthPx,
          height: RULER_SIZE,
          cursor: 'row-resize',
          touchAction: 'none',
          backgroundImage: ticks('right'),
          backgroundSize: `100% ${RULER_SIZE / 2}px, 100% ${RULER_SIZE / 4}px`,
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'bottom, bottom',
        }}
      >
        {labels(widthPx).map((i) => (
          <span key={i} className="pointer-events-none absolute top-0.5" style={{ left: i * majorPx + 2 }}>
            {rulerNumber(i * division.majorMm, scale.unit)}
          </span>
        ))}
      </div>
      <div
        data-ruler="left"
        title={title('vertical')}
        className={rulerClass}
        onPointerDown={(e) => onStartGuide('vertical', e)}
        style={{
          top: 0,
          left: -RULER_SIZE - 4,
          width: RULER_SIZE,
          height: heightPx,
          cursor: 'col-resize',
          touchAction: 'none',
          backgroundImage: ticks('bottom'),
          backgroundSize: `${RULER_SIZE / 2}px 100%, ${RULER_SIZE / 4}px 100%`,
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'right, right',
        }}
      >
        {labels(heightPx).map((i) => (
          <span key={i} className="pointer-events-none absolute left-px" style={{ top: i * majorPx + 2 }}>
            {rulerNumber(i * division.majorMm, scale.unit)}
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
  onZoomTo,
  showRulers,
  scale = PAPER_SCALE,
  onCreateGuide,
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

  /* ---------------- Zoom med Shift/Ctrl + scroll omkring musen ---------------- */

  const zoom = document?.zoom ?? 1;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const onZoomToRef = useRef(onZoomTo);
  onZoomToRef.current = onZoomTo;
  const zoomAnchor = useRef<{ pageNumber: number; fx: number; fy: number; clientX: number; clientY: number } | null>(null);

  useEffect(() => {
    const root = scrollRef.current;
    if (root === null || documentId === null) return;
    const onWheel = (event: WheelEvent): void => {
      if (!(event.shiftKey || event.ctrlKey || event.metaKey) || onZoomToRef.current === undefined) return;
      event.preventDefault();
      // Med Shift leverer Chromium ofte rullet som deltaX.
      const delta = event.deltaY !== 0 ? event.deltaY : event.deltaX;
      if (delta === 0) return;
      const perUnit = event.deltaMode === 1 ? 0.05 : event.deltaMode === 2 ? 0.5 : 0.0015;
      const factor = Math.min(1.25, Math.max(0.8, Math.exp(-delta * perUnit)));
      const next = Math.min(4, Math.max(0.25, zoomRef.current * factor));
      if (Math.abs(next - zoomRef.current) < 0.005) return;
      // Husk punktet under musen (side + brøkdel), så det bliver stående efter zoom.
      let best: { pageNumber: number; rect: DOMRect; distance: number } | null = null;
      for (const [pageNumber, element] of pageRefs.current) {
        const rect = element.getBoundingClientRect();
        const dx = Math.max(rect.left - event.clientX, 0, event.clientX - rect.right);
        const dy = Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom);
        const distance = Math.hypot(dx, dy);
        if (best === null || distance < best.distance) best = { pageNumber, rect, distance };
      }
      if (best !== null) {
        zoomAnchor.current = {
          pageNumber: best.pageNumber,
          fx: (event.clientX - best.rect.left) / Math.max(1, best.rect.width),
          fy: (event.clientY - best.rect.top) / Math.max(1, best.rect.height),
          clientX: event.clientX,
          clientY: event.clientY,
        };
      }
      onZoomToRef.current(next);
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, [documentId]);

  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    const root = scrollRef.current;
    if (anchor === null || root === null) return;
    zoomAnchor.current = null;
    const element = pageRefs.current.get(anchor.pageNumber);
    if (element === undefined) return;
    const rect = element.getBoundingClientRect();
    root.scrollLeft += rect.left + anchor.fx * rect.width - anchor.clientX;
    root.scrollTop += rect.top + anchor.fy * rect.height - anchor.clientY;
  }, [zoom]);

  /* ---------------- Hjælpelinjer trækkes ud fra linealerne ---------------- */

  const [guideDraft, setGuideDraft] = useState<{
    pageNumber: number;
    orientation: GuideOrientation;
    fraction: number;
  } | null>(null);
  const onCreateGuideRef = useRef(onCreateGuide);
  onCreateGuideRef.current = onCreateGuide;

  const startGuide = (
    pageNumber: number,
    orientation: GuideOrientation,
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    if (event.button !== 0 || onCreateGuideRef.current === undefined) return;
    event.preventDefault();
    const element = pageRefs.current.get(pageNumber);
    if (element === undefined) return;
    const fractionAt = (clientX: number, clientY: number): number => {
      const rect = element.getBoundingClientRect();
      return orientation === 'horizontal'
        ? (clientY - rect.top) / Math.max(1, rect.height)
        : (clientX - rect.left) / Math.max(1, rect.width);
    };
    setGuideDraft({ pageNumber, orientation, fraction: -1 });
    const move = (e: PointerEvent): void => setGuideDraft({ pageNumber, orientation, fraction: fractionAt(e.clientX, e.clientY) });
    const up = (e: PointerEvent): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      setGuideDraft(null);
      const fraction = fractionAt(e.clientX, e.clientY);
      if (fraction > 0 && fraction < 1) onCreateGuideRef.current?.(pageNumber, orientation, fraction);
    };
    const cancel = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      setGuideDraft(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };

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
              const pxPerPt = PT_TO_PX * document.zoom;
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
                  {showRulers && (
                    <PageRulers
                      widthPx={widthPx}
                      heightPx={heightPx}
                      scale={scale}
                      pxPerPt={pxPerPt}
                      onStartGuide={(orientation, event) => startGuide(page.pageNumber, orientation, event)}
                    />
                  )}
                  {guideDraft?.pageNumber === page.pageNumber && guideDraft.fraction >= 0 && guideDraft.fraction <= 1 && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute z-10 border-cyan-500"
                      style={
                        guideDraft.orientation === 'horizontal'
                          ? { left: 0, right: 0, top: guideDraft.fraction * heightPx, borderTopWidth: 1, borderStyle: 'dashed' }
                          : { top: 0, bottom: 0, left: guideDraft.fraction * widthPx, borderLeftWidth: 1, borderStyle: 'dashed' }
                      }
                    />
                  )}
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
