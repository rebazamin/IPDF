/**
 * Redigering af tekst direkte på siden (ingen popup).
 * Vises præcis oven på teksten med samme font, størrelse og farve, plus en lille
 * værktøjslinje til font, størrelse, fed/kursiv, farve og slet.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { HexColor, PdfAnnotation } from '../../shared/types';
import {
  ASCENT,
  canvasFont,
  cssFamily,
  embeddedFont,
  fallbackFamily,
  isEmbeddedFamily,
  LINE_HEIGHT,
  missingChars,
  STANDARD_FAMILIES,
  textFrame,
  textPadding,
  withLocalSize,
} from './fonts';

interface Props {
  annotation: PdfAnnotation;
  /** Funktion der giver annotationens rektangel i skærmkoordinater (følger scroll/zoom). */
  locate: () => { left: number; top: number; pxPerPt: number } | null;
  onCommit: (a: PdfAnnotation) => void;
  onCancel: () => void;
  /** Slet: ny tekst fjernes; redigeret original-tekst efterlades som dækfelt (tekst slettet). */
  onDelete: () => void;
}

let measureCanvas: HTMLCanvasElement | null = null;
function measure(a: PdfAnnotation, text: string): number {
  measureCanvas ??= document.createElement('canvas');
  const ctx = measureCanvas.getContext('2d');
  if (!ctx) return text.length * (a.fontSize ?? 14) * 0.55;
  ctx.font = canvasFont(a, a.fontSize ?? 14);
  return Math.max(0, ...text.split(/\r?\n/).map((line) => ctx.measureText(line).width));
}

/**
 * Tilpasser rektanglet til teksten (i tekstens egen retning); en dækflade bliver
 * aldrig mindre end originalen. minLength/minDepth er lokale mål.
 */
function fit(a: PdfAnnotation, minLength: number, minDepth: number): PdfAnnotation {
  const size = a.fontSize ?? 14;
  const lines = Math.max(1, (a.content ?? '').split(/\r?\n/).length);
  const length = measure(a, a.content ?? '') + textPadding(a) * 2 + 1;
  const depth = size * (ASCENT + 0.3 + (lines - 1) * LINE_HEIGHT) + textPadding(a);
  return withLocalSize(a, Math.max(minLength, length), Math.max(minDepth, depth));
}

const toolbarButton =
  'flex h-7 min-w-7 items-center justify-center rounded px-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-700';

export function TextEditor({ annotation, locate, onCommit, onCancel, onDelete }: Props): React.JSX.Element | null {
  const [draft, setDraft] = useState<PdfAnnotation>(annotation);
  const [position, setPosition] = useState(locate());
  const container = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const initialFrame = textFrame(annotation);
  const minimum = useRef({
    width: annotation.background ? initialFrame.length : 0,
    height: annotation.background ? initialFrame.depth : 0,
  });
  const original = embeddedFont(annotation.fontFamily);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // Følg siden ved scroll og zoom.
  useLayoutEffect(() => {
    const update = () => setPosition(locate());
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    const id = window.setInterval(update, 250);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
      window.clearInterval(id);
    };
  }, [locate]);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  // Klik uden for editoren gemmer ændringen.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (container.current && e.target instanceof Node && !container.current.contains(e.target)) {
        onCommit(fit(draftRef.current, minimum.current.width, minimum.current.height));
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [onCommit]);

  if (position === null) return null;

  const fitted = fit(draft, minimum.current.width, minimum.current.height);
  const local = textFrame(fitted);
  const { pxPerPt } = position;
  const size = draft.fontSize ?? 14;
  const missing = missingChars(draft.fontFamily, draft.content ?? '');
  const standardOnly = !isEmbeddedFamily(draft.fontFamily);

  const setFamily = (value: string) => {
    if (value === 'original' && original) {
      setDraft({ ...draft, fontFamily: annotation.fontFamily, fontWeight: 'normal', fontStyle: 'normal' });
    } else {
      const font = embeddedFont(draft.fontFamily);
      setDraft({
        ...draft,
        fontFamily: value,
        // Skift fra originalfont: behold dens vægt og stil.
        fontWeight: font ? (font.bold ? 'bold' : 'normal') : draft.fontWeight,
        fontStyle: font ? (font.italic ? 'italic' : 'normal') : draft.fontStyle,
      });
    }
  };

  const commit = () => {
    let result = fitted;
    if (missing.length > 0) {
      const font = embeddedFont(result.fontFamily);
      result = fit(
        {
          ...result,
          fontFamily: fallbackFamily(result.fontFamily),
          fontWeight: font?.bold ? 'bold' : result.fontWeight,
          fontStyle: font?.italic ? 'italic' : result.fontStyle,
        },
        minimum.current.width,
        minimum.current.height,
      );
    }
    onCommit(result);
  };

  const toolbarTop = position.top - 42 < 8 ? position.top + local.depth * pxPerPt + 6 : position.top - 42;

  return createPortal(
    <div ref={container} data-text-editor="" className="fixed inset-0 z-40" style={{ pointerEvents: 'none' }}>
      <div
        role="toolbar"
        aria-label="Tekstformat"
        className="absolute flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 shadow-xl dark:border-slate-700 dark:bg-slate-800"
        style={{ left: Math.max(8, position.left), top: toolbarTop, pointerEvents: 'auto' }}
      >
        <select
          aria-label="Font"
          value={isEmbeddedFamily(draft.fontFamily) ? 'original' : (draft.fontFamily ?? 'Helvetica')}
          onChange={(e) => setFamily(e.target.value)}
          className="h-7 max-w-44 rounded border border-slate-200 bg-white px-1 text-xs text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        >
          {original && <option value="original">Original: {original.name}</option>}
          {STANDARD_FAMILIES.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
        <input
          aria-label="Skriftstørrelse"
          type="number"
          min={4}
          max={200}
          step={0.5}
          value={Math.round(size * 10) / 10}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isFinite(value) && value >= 4 && value <= 200) setDraft({ ...draft, fontSize: value });
          }}
          className="h-7 w-14 rounded border border-slate-200 bg-white px-1 text-xs text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        />
        <button
          type="button"
          aria-label="Fed"
          aria-pressed={draft.fontWeight === 'bold'}
          disabled={!standardOnly}
          title={standardOnly ? 'Fed' : 'Originalfonten har sin egen vægt'}
          onClick={() => setDraft({ ...draft, fontWeight: draft.fontWeight === 'bold' ? 'normal' : 'bold' })}
          className={`${toolbarButton} ${draft.fontWeight === 'bold' ? 'bg-slate-200 dark:bg-slate-600' : ''}`}
        >
          B
        </button>
        <button
          type="button"
          aria-label="Kursiv"
          aria-pressed={draft.fontStyle === 'italic'}
          disabled={!standardOnly}
          onClick={() => setDraft({ ...draft, fontStyle: draft.fontStyle === 'italic' ? 'normal' : 'italic' })}
          className={`${toolbarButton} italic ${draft.fontStyle === 'italic' ? 'bg-slate-200 dark:bg-slate-600' : ''}`}
        >
          I
        </button>
        <input
          aria-label="Tekstfarve"
          type="color"
          value={draft.color.slice(0, 7)}
          onChange={(e) => setDraft({ ...draft, color: e.target.value.toUpperCase() as HexColor })}
          className="h-7 w-8 cursor-pointer rounded border border-slate-200 bg-transparent p-0.5 dark:border-slate-600"
        />
        <span className="mx-0.5 h-5 w-px bg-slate-200 dark:bg-slate-600" />
        <button type="button" aria-label="Slet tekst" title="Slet tekst" onClick={onDelete} className={`${toolbarButton} text-rose-600 dark:text-rose-400`}>
          Slet
        </button>
        <button
          type="button"
          aria-label="Færdig"
          title="Færdig (Ctrl+Enter)"
          onClick={commit}
          className="flex h-7 items-center rounded bg-indigo-600 px-2 text-xs font-semibold text-white hover:bg-indigo-500"
        >
          Færdig
        </button>
      </div>

      {missing.length > 0 && (
        <div
          role="status"
          className="absolute rounded-md bg-amber-50 px-2 py-1 text-[11px] text-amber-800 shadow dark:bg-amber-500/20 dark:text-amber-100"
          style={{ left: Math.max(8, position.left), top: position.top + local.depth * pxPerPt + 6, pointerEvents: 'auto' }}
        >
          {missing.slice(0, 6).join(' ')} findes ikke i originalfonten – gemmes med {STANDARD_FAMILIES.find((f) => f.id === fallbackFamily(draft.fontFamily))?.label}.
        </div>
      )}

      <textarea
        ref={area}
        aria-label="Tekst"
        value={draft.content ?? ''}
        spellCheck={false}
        onChange={(e) => setDraft({ ...draft, content: e.target.value })}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            commit();
          }
        }}
        wrap="off"
        className="absolute resize-none overflow-hidden outline-none ring-2 ring-indigo-500/70"
        style={{
          pointerEvents: 'auto',
          left: position.left,
          top: position.top,
          width: local.length * pxPerPt + 2,
          height: local.depth * pxPerPt + 2,
          padding: `${(textPadding(draft) / 2) * pxPerPt}px ${textPadding(draft) * pxPerPt}px 0`,
          margin: 0,
          border: 0,
          fontFamily: cssFamily(draft.fontFamily),
          fontSize: size * pxPerPt,
          fontWeight: draft.fontWeight === 'bold' ? 700 : 400,
          fontStyle: draft.fontStyle === 'italic' ? 'italic' : 'normal',
          lineHeight: `${size * LINE_HEIGHT * pxPerPt}px`,
          color: draft.color,
          background: draft.background ?? 'rgba(255,255,255,0.6)',
          whiteSpace: 'pre',
        }}
      />
    </div>,
    document.body,
  );
}
