import { useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { PdfAnnotation, PdfPageInfo, PdfPoint } from '../../shared/types';
import { useStudioStore, type StudioDocument } from '../store/session';
import { displaySize, pageMatrix, screenToPdf, type Box } from './coordinates';
import { Artwork } from './Artwork';

type Gesture = {
  pointer: number;
  kind: 'create' | 'move' | 'resize';
  start: PdfPoint;
  initial: PdfAnnotation;
  current: PdfAnnotation;
};
interface Props {
  doc: StudioDocument;
  info: PdfPageInfo;
  box: Box;
  thumbnail: boolean;
}
const clamp = (n: number, min: number, max: number) => Math.min(Math.max(min, max), Math.max(min, n));

function rectangle(a: PdfPoint, b: PdfPoint) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.max(1, Math.abs(a.x - b.x)),
    height: Math.max(1, Math.abs(a.y - b.y)),
  };
}

function dragAnnotation(g: Gesture, p: PdfPoint, box: Box): PdfAnnotation {
  const a = g.initial;
  const dx = p.x - g.start.x,
    dy = p.y - g.start.y;
  if (g.kind === 'create') {
    if (!a.points) return { ...a, ...rectangle(g.start, p) };
    const prev = g.current;
    const points = prev.points ?? [];
    const last = points.at(-1);
    if (last?.x === p.x && last.y === p.y) return prev;
    const x = Math.min(prev.x, p.x),
      y = Math.min(prev.y, p.y);
    return {
      ...prev,
      x,
      y,
      width: Math.max(prev.x + prev.width, p.x) - x,
      height: Math.max(prev.y + prev.height, p.y) - y,
      points: [...points, p],
    };
  }
  if (g.kind === 'move') {
    const x = clamp(a.x + dx, box.x, box.x + box.width - a.width),
      y = clamp(a.y + dy, box.y, box.y + box.height - a.height);
    return { ...a, x, y, points: a.points?.map((pt) => ({ x: pt.x + x - a.x, y: pt.y + y - a.y })) };
  }
  const width = clamp(a.width + dx, 1, box.x + box.width - a.x),
    height = clamp(a.height + dy, 1, box.y + box.height - a.y);
  return {
    ...a,
    width,
    height,
    fontSize: a.fontSize && (a.fontSize * height) / Math.max(1, a.height),
    points: a.points?.map((pt) => ({
      x: a.x + ((pt.x - a.x) * width) / Math.max(1, a.width),
      y: a.y + ((pt.y - a.y) * height) / Math.max(1, a.height),
    })),
  };
}

function defaultBounds(a: PdfAnnotation, box: Box) {
  const sizes: Partial<Record<PdfAnnotation['type'], [number, number]>> = {
    text: [160, 32],
    'form-text': [160, 32],
    'form-checkbox': [18, 18],
    image: [100, 75],
    highlight: [75, 14],
    redact: [75, 18],
  };
  const size = sizes[a.type];
  if (!size) return a;
  const width = Math.min(box.width, size[0]),
    height = Math.min(box.height, size[1]);
  return {
    ...a,
    width,
    height,
    x: clamp(a.x, box.x, box.x + box.width - width),
    y: clamp(a.y, box.y, box.y + box.height - height),
  };
}

export function Overlay({ doc, info, box, thumbnail }: Props) {
  const tool = useStudioStore((s) => s.activeTool);
  const store = useStudioStore.getState;
  const annotations = doc.state.annotations.filter((a) => a.pageNumber === info.pageNumber);
  const selected = annotations.find((a) => a.id === doc.selectedAnnotationId);
  const svg = useRef<SVGSVGElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pendingImage = useRef<PdfAnnotation | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const [draft, setDraft] = useState<PdfAnnotation | null>(null);
  const [editor, setEditor] = useState<PdfAnnotation | null>(null);
  const size = displaySize(box, info.rotation);
  const interactive = !thumbnail && !info.isDeleted;
  const currentTab = () => store().activeDocumentId === doc.state.id;
  const commit = (a: PdfAnnotation) => {
    if (!currentTab()) return;
    if (annotations.some((item) => item.id === a.id)) store().updateAnnotation(a.id, a);
    else store().addAnnotation(a);
    store().selectAnnotation(a.id);
  };
  const location = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const zoom = rect.width / size.width / (96 / 72);
    // CanvasArea rounds each CSS dimension separately.
    const pt = screenToPdf(
      {
        x: e.clientX - rect.left,
        y: ((e.clientY - rect.top) * (size.height * rect.width)) / (size.width * rect.height),
      },
      box,
      info.rotation,
      zoom,
    );
    return { x: clamp(pt.x, box.x, box.x + box.width), y: clamp(pt.y, box.y, box.y + box.height) };
  };
  const start = (e: PointerEvent<SVGSVGElement>) => {
    if (!interactive || e.button !== 0 || gesture.current || editor || !currentTab()) return;
    const p = location(e);
    let initial: PdfAnnotation;
    let kind: Gesture['kind'] = 'create';
    if (tool === 'select') {
      const el = (e.target as Element).closest('[data-annotation]');
      const hit = annotations.find((a) => a.id === el?.getAttribute('data-annotation'));
      store().selectAnnotation(hit?.id ?? null);
      if (!hit) return;
      initial = hit;
      kind = (e.target as Element).hasAttribute('data-resize') ? 'resize' : 'move';
    } else {
      initial = {
        id: crypto.randomUUID(),
        type: tool,
        pageNumber: info.pageNumber,
        ...p,
        width: 1,
        height: 1,
        color: tool === 'highlight' ? '#FFDB0066' : '#18222B',
        strokeWidth: tool === 'signature' ? 2 : 1.5,
        fontSize: tool === 'text' || tool === 'form-text' ? 14 : undefined,
        points: tool === 'draw' || tool === 'signature' ? [p] : undefined,
        content: tool === 'form-checkbox' ? 'true' : undefined,
      };
    }
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = { pointer: e.pointerId, kind, start: p, initial, current: initial };
    setDraft(initial);
  };
  const reset = () => {
    gesture.current = null;
    setDraft(null);
  };
  const finish = (e: PointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    const p = location(e);
    let a = dragAnnotation(g, p, box);
    reset();
    if (!currentTab()) return;
    if (g.kind !== 'create') {
      if (p.x !== g.start.x || p.y !== g.start.y) commit(a);
      return;
    }
    if (Math.hypot(p.x - g.start.x, p.y - g.start.y) < 3 && !a.points) a = defaultBounds(a, box);
    if (a.type === 'text' || a.type === 'form-text') setEditor(a);
    else if (a.type === 'image') {
      pendingImage.current = a;
      input.current?.click();
    } else commit(a);
  };
  const readImage = async (file: File | undefined) => {
    const a = pendingImage.current;
    pendingImage.current = null;
    if (!file || !a) return;
    try {
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Billedet kunne ikke læses.'));
        reader.readAsDataURL(file);
      });
      if (!/^data:image\/(png|jpeg);base64,/i.test(url)) throw new Error('Vælg en PNG- eller JPEG-fil.');
      const image = new Image();
      image.src = url;
      await image.decode();
      commit({ ...a, content: url });
    } catch (e) {
      store().notify('error', e instanceof Error ? e.message : 'Billedet kunne ikke åbnes.');
    }
  };
  const shown = draft ? [...annotations.filter((a) => a.id !== draft.id), draft] : annotations;
  const selection = interactive && tool === 'select' ? (draft ?? selected) : null;
  const handle = Math.max(4, (size.width * 8) / (svg.current?.clientWidth || size.width));
  return (
    <>
      <svg
        ref={svg}
        aria-label={thumbnail ? undefined : 'Annotationer'}
        className="absolute inset-0 h-full w-full"
        viewBox={'0 0 ' + size.width + ' ' + size.height}
        preserveAspectRatio="none"
        style={{
          pointerEvents: interactive && tool !== 'select' ? 'auto' : 'none',
          touchAction: interactive && tool !== 'select' ? 'none' : undefined,
        }}
        onPointerDown={start}
        onPointerMove={(e) => {
          const g = gesture.current;
          if (!g || g.pointer !== e.pointerId) return;
          g.current = dragAnnotation(g, location(e), box);
          setDraft(g.current);
        }}
        onPointerUp={finish}
        onLostPointerCapture={reset}
        onPointerCancel={reset}
        onDoubleClick={(e) => {
          if (!interactive || tool !== 'select') return;
          const id = (e.target as Element).closest('[data-annotation]')?.getAttribute('data-annotation');
          const a = annotations.find((item) => item.id === id);
          if (a?.type === 'text' || a?.type === 'form-text') setEditor(a);
          if (a?.type === 'form-checkbox') commit({ ...a, content: a.content === 'true' ? 'false' : 'true' });
        }}
      >
        <g transform={'matrix(' + pageMatrix(box, info.rotation).join(' ') + ')'}>
          {shown
            .slice()
            .sort((a, b) => Number(a.type === 'redact') - Number(b.type === 'redact'))
            .map((a) => (
              <g
                key={a.id}
                data-annotation={a.id}
                style={{
                  pointerEvents: interactive && tool === 'select' ? 'all' : 'none',
                  touchAction: 'none',
                }}
              >
                <rect x={a.x} y={a.y} width={a.width} height={a.height} fill="transparent" />
                {(a.type !== 'image' || a.content) && <Artwork a={a} />}
              </g>
            ))}
          {selection && (
            <g data-annotation={selection.id} fill="none" stroke="#4F46E5" pointerEvents="none">
              <rect
                x={selection.x}
                y={selection.y}
                width={selection.width}
                height={selection.height}
                vectorEffect="non-scaling-stroke"
                strokeDasharray="4 2"
              />
              <rect
                data-resize=""
                x={selection.x + selection.width - handle / 2}
                y={selection.y + selection.height - handle / 2}
                width={handle}
                height={handle}
                fill="white"
                pointerEvents="all"
                style={{ cursor: 'nwse-resize', touchAction: 'none' }}
              />
            </g>
          )}
        </g>
      </svg>
      {interactive && (
        <input
          ref={input}
          hidden
          type="file"
          accept="image/png,image/jpeg"
          onChange={(e) => {
            void readImage(e.currentTarget.files?.[0]);
            e.currentTarget.value = '';
          }}
        />
      )}
      {editor &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Rediger tekst"
            className="fixed inset-0 z-50 grid place-items-center bg-black/40"
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') setEditor(null);
            }}
          >
            <form
              className="grid gap-3 rounded-xl bg-white p-4 text-slate-900 shadow-xl"
              onSubmit={(e) => {
                e.preventDefault();
                commit(editor);
                setEditor(null);
              }}
            >
              <label>
                Tekst
                <textarea
                  autoFocus
                  rows={3}
                  className="mt-1 block w-72 rounded border p-2"
                  value={editor.content ?? ''}
                  onChange={(e) => setEditor({ ...editor, content: e.target.value })}
                />
              </label>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setEditor(null)}>
                  Annuller
                </button>
                <button type="submit" className="rounded bg-indigo-600 px-3 py-1 text-white">
                  Anvend
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}
    </>
  );
}
