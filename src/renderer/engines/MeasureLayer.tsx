/**
 * Mål & Præcision på én side: gitter, hjælpelinjer, målinger og kalibrering.
 *
 * Ligger oven på annotationslaget. Når et måleværktøj er aktivt, tager laget
 * musen; ellers kan kun hjælpelinjer og måleetiketter klikkes/trækkes.
 * Alle data gemmes i lagrede koordinater (PDF-punkter, urotereret side).
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { PdfGuide, PdfMeasurement, PdfPageInfo, PdfPoint } from '../../shared/types';
import { useStudioStore, type MeasureTool, type StudioDocument } from '../store/session';
import { displaySize, pageMatrix, type Box } from './coordinates';
import {
  displayOrigin,
  displayToStored,
  distance,
  labelAnchor,
  measurementLabel,
  rulerDivision,
  snapPoint,
  type SnapKind,
} from './measure';

const MEASURE_COLOR = '#DC2626';
const CALIBRATE_COLOR = '#D97706';
const GUIDE_COLOR = '#06B6D4';
const SNAP_TOLERANCE_PX = 8;

interface Props {
  doc: StudioDocument;
  info: PdfPageInfo;
  box: Box;
  /** CSS-pixel pr. vist PDF-punkt (følger zoom). */
  pxPerPt: number;
}

interface Draft {
  points: PdfPoint[];
  /** Punktet under musen (efter snap). */
  cursor: PdfPoint | null;
  snap: SnapKind[];
  /** Hvor knappen blev trykket ned (til træk-for-at-måle). */
  pressAt: PdfPoint | null;
}

const EMPTY: Draft = { points: [], cursor: null, snap: [], pressAt: null };

function apply(m: readonly number[], p: PdfPoint): PdfPoint {
  return { x: m[0]! * p.x + m[2]! * p.y + m[4]!, y: m[1]! * p.x + m[3]! * p.y + m[5]! };
}

function dedupe(points: readonly PdfPoint[]): PdfPoint[] {
  return points.filter((p, i) => i === 0 || distance(p, points[i - 1]!) > 0.01);
}

function minimumPoints(tool: MeasureTool): number {
  return tool === 'area' ? 3 : 2;
}

export function MeasureLayer({ doc, info, box, pxPerPt }: Props): React.JSX.Element | null {
  const measureTool = useStudioStore((s) => s.measureTool);
  const activeTool = useStudioStore((s) => s.activeTool);
  const snapEnabled = useStudioStore((s) => s.snapEnabled);
  const showGrid = useStudioStore((s) => s.showGrid);
  const selectedId = useStudioStore((s) => s.selectedMeasurementId);
  const pending = useStudioStore((s) => s.pendingCalibration);
  const store = useStudioStore.getState;

  const svg = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [guideDrag, setGuideDrag] = useState<{ id: string; position: number; pointer: number } | null>(null);

  const { scale, measurements, guides } = doc.state;
  const size = displaySize(box, info.rotation);
  const matrix = pageMatrix(box, info.rotation);
  const pageMeasurements = measurements.filter((m) => m.pageNumber === info.pageNumber);
  const pageGuides = guides.filter((g) => g.pageNumber === info.pageNumber);
  const division = rulerDivision(scale, pxPerPt);
  const origin = displayOrigin(box, info.rotation);
  const px = (n: number) => n / pxPerPt; // skærm-pixel → PDF-punkter
  const interactive = measureTool !== null && !info.isDeleted;
  const isCurrent = () => store().activeDocumentId === doc.state.id;

  // Ryd kladde ved værktøjsskift eller efter afsluttet kalibrering.
  useEffect(() => setDraft(EMPTY), [measureTool, doc.state.id]);
  useEffect(() => {
    if (pending === null && measureTool === 'calibrate') setDraft(EMPTY);
  }, [pending, measureTool]);

  const vertices = useMemo(
    () => pageMeasurements.flatMap((m) => m.points),
    [pageMeasurements],
  );

  const locate = (e: { clientX: number; clientY: number }): PdfPoint => {
    const el = svg.current;
    if (el === null) return { x: box.x, y: box.y };
    const rect = el.getBoundingClientRect();
    const p = displayToStored(
      {
        x: ((e.clientX - rect.left) * size.width) / Math.max(1, rect.width),
        y: ((e.clientY - rect.top) * size.height) / Math.max(1, rect.height),
      },
      box,
      info.rotation,
    );
    return {
      x: Math.min(box.x + box.width, Math.max(box.x, p.x)),
      y: Math.min(box.y + box.height, Math.max(box.y, p.y)),
    };
  };

  const snapped = (
    e: { clientX: number; clientY: number; shiftKey: boolean; altKey: boolean },
    points: readonly PdfPoint[],
  ) => {
    const raw = locate(e);
    const anchor = e.shiftKey ? (points.at(-1) ?? null) : null;
    if (!snapEnabled || e.altKey) {
      return anchor ? snapPoint(raw, { guides: [], vertices: [], grid: null, tolerance: 0 }, anchor) : { point: raw, kinds: [] as SnapKind[] };
    }
    return snapPoint(
      raw,
      {
        guides: pageGuides,
        vertices: [...vertices, ...points],
        grid: showGrid ? { origin, step: division.minorPt } : null,
        tolerance: px(SNAP_TOLERANCE_PX),
      },
      anchor,
    );
  };

  const commit = (tool: MeasureTool, points: readonly PdfPoint[]) => {
    const clean = dedupe(points);
    setDraft(EMPTY);
    if (!isCurrent() || clean.length < minimumPoints(tool)) return;
    if (tool === 'calibrate') {
      const length = distance(clean[0]!, clean.at(-1)!);
      if (length < px(4)) return;
      setDraft({ ...EMPTY, points: [clean[0]!, clean.at(-1)!] }); // vis linjen mens dialogen er åben
      store().requestCalibration(length);
      return;
    }
    const measurement: PdfMeasurement = {
      id: crypto.randomUUID(),
      kind: tool,
      pageNumber: info.pageNumber,
      points: tool === 'distance' ? [clean[0]!, clean.at(-1)!] : clean,
      color: MEASURE_COLOR,
    };
    store().addMeasurement(measurement);
    store().selectMeasurement(measurement.id);
  };

  // Tastatur mens der tegnes: Enter afslutter, Backspace fjerner sidste punkt, Esc annullerer.
  useEffect(() => {
    if (draft.points.length === 0 || measureTool === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setDraft(EMPTY);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        commit(measureTool, draft.points);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setDraft((d) => ({ ...d, points: d.points.slice(0, -1) }));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!interactive || e.button !== 0 || measureTool === null || pending !== null || !isCurrent()) return;
    e.preventDefault();
    e.stopPropagation();
    const { point } = snapped(e, draft.points);
    const twoPoint = measureTool === 'distance' || measureTool === 'calibrate';
    if (draft.points.length === 0) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraft({ points: [point], cursor: point, snap: [], pressAt: point });
      return;
    }
    if (twoPoint) {
      commit(measureTool, [draft.points[0]!, point]);
      return;
    }
    // Polylinje/areal: klik på første punkt lukker arealet.
    const first = draft.points[0]!;
    if (measureTool === 'area' && draft.points.length >= 3 && distance(first, point) <= px(SNAP_TOLERANCE_PX)) {
      commit(measureTool, draft.points);
      return;
    }
    setDraft((d) => ({ ...d, points: [...d.points, point], cursor: point }));
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!interactive) return;
    const result = snapped(e, draft.points);
    setDraft((d) => ({ ...d, cursor: result.point, snap: result.kinds }));
  };

  const onPointerUp = (e: PointerEvent<SVGSVGElement>) => {
    if (!interactive || measureTool === null) return;
    const start = draft.pressAt;
    if (start === null) return;
    const { point } = snapped(e, draft.points);
    const dragged = distance(start, point) > px(6);
    if (dragged && (measureTool === 'distance' || measureTool === 'calibrate')) commit(measureTool, [start, point]);
    else setDraft((d) => ({ ...d, pressAt: null }));
  };

  /* ---------------- Hjælpelinjer: træk for at flytte, træk ud af siden for at slette ---------------- */

  const guideInteractive = measureTool === null && activeTool === 'select' && !info.isDeleted;

  const onGuideDown = (e: PointerEvent<SVGLineElement>, guide: PdfGuide) => {
    if (!guideInteractive || e.button !== 0 || !isCurrent()) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setGuideDrag({ id: guide.id, position: guide.position, pointer: e.pointerId });
  };
  const guidePosition = (guide: PdfGuide, e: { clientX: number; clientY: number }) => {
    const el = svg.current;
    if (el === null) return guide.position;
    const rect = el.getBoundingClientRect();
    const p = displayToStored(
      {
        x: ((e.clientX - rect.left) * size.width) / Math.max(1, rect.width),
        y: ((e.clientY - rect.top) * size.height) / Math.max(1, rect.height),
      },
      box,
      info.rotation,
    );
    return guide.axis === 'x' ? p.x : p.y;
  };
  const onGuideMove = (e: PointerEvent<SVGLineElement>, guide: PdfGuide) => {
    if (guideDrag?.id !== guide.id || guideDrag.pointer !== e.pointerId) return;
    setGuideDrag({ ...guideDrag, position: guidePosition(guide, e) });
  };
  const onGuideUp = (e: PointerEvent<SVGLineElement>, guide: PdfGuide) => {
    if (guideDrag?.id !== guide.id || guideDrag.pointer !== e.pointerId) return;
    const position = guidePosition(guide, e);
    setGuideDrag(null);
    const min = guide.axis === 'x' ? box.x : box.y;
    const max = guide.axis === 'x' ? box.x + box.width : box.y + box.height;
    if (position < min - px(4) || position > max + px(4)) store().removeGuide(guide.id);
    else store().moveGuide(guide.id, position);
  };

  /* ---------------- Tegning ---------------- */

  const stroke = px(1.5);
  const vertexR = px(3);
  const fontSize = px(11);
  const guideLine = (g: PdfGuide) => {
    const position = guideDrag?.id === g.id ? guideDrag.position : g.position;
    return g.axis === 'x'
      ? { x1: position, y1: box.y, x2: position, y2: box.y + box.height }
      : { x1: box.x, y1: position, x2: box.x + box.width, y2: position };
  };

  const draftPoints =
    draft.points.length > 0 && draft.cursor && pending === null
      ? [...draft.points, draft.cursor]
      : draft.points;
  const draftTool = measureTool ?? 'distance';
  const draftColor = measureTool === 'calibrate' ? CALIBRATE_COLOR : MEASURE_COLOR;
  const draftMeasurement: PdfMeasurement | null =
    draftPoints.length >= 2 && measureTool !== null
      ? {
          id: 'draft',
          kind: draftTool === 'calibrate' ? 'distance' : draftTool,
          pageNumber: info.pageNumber,
          points: draftPoints,
          color: draftColor,
        }
      : null;

  const placed: Array<{ x: number; y: number; width: number; height: number }> = [];
  const labels = [...pageMeasurements, ...(draftMeasurement && draftTool !== 'calibrate' ? [draftMeasurement] : [])];

  if (!showGrid && pageMeasurements.length === 0 && pageGuides.length === 0 && measureTool === null) return null;

  return (
    <svg
      ref={svg}
      aria-label="Mål og hjælpelinjer"
      data-measure-layer=""
      className="absolute inset-0 h-full w-full"
      viewBox={`0 0 ${size.width} ${size.height}`}
      preserveAspectRatio="none"
      style={{
        pointerEvents: interactive ? 'auto' : 'none',
        touchAction: interactive ? 'none' : undefined,
        cursor: interactive ? 'crosshair' : undefined,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => setDraft((d) => ({ ...d, cursor: d.points.length ? d.cursor : null, snap: [] }))}
      onDoubleClick={(e) => {
        if (!interactive || measureTool === null || measureTool === 'distance' || measureTool === 'calibrate') return;
        e.preventDefault();
        if (dedupe(draft.points).length >= minimumPoints(measureTool)) commit(measureTool, draft.points);
      }}
    >
      <defs>
        {showGrid && (
          <pattern
            id={`grid-${doc.state.id}-${info.pageNumber}`}
            patternUnits="userSpaceOnUse"
            x={origin.x}
            y={origin.y}
            width={division.majorPt}
            height={division.majorPt}
          >
            {Array.from({ length: Math.round(division.majorPt / division.minorPt) }, (_, i) => {
              const at = i * division.minorPt;
              const major = i === 0;
              return (
                <g key={i} stroke={major ? 'rgba(79,70,229,0.35)' : 'rgba(79,70,229,0.14)'} strokeWidth={px(major ? 1 : 0.75)}>
                  <line x1={at} y1={0} x2={at} y2={division.majorPt} />
                  <line x1={0} y1={at} x2={division.majorPt} y2={at} />
                </g>
              );
            })}
          </pattern>
        )}
      </defs>

      <g transform={`matrix(${matrix.join(' ')})`}>
        {showGrid && (
          <rect
            x={box.x}
            y={box.y}
            width={box.width}
            height={box.height}
            fill={`url(#grid-${doc.state.id}-${info.pageNumber})`}
            pointerEvents="none"
          />
        )}

        {pageGuides.map((g) => (
          <g key={g.id}>
            <line {...guideLine(g)} stroke={GUIDE_COLOR} strokeWidth={px(1)} strokeDasharray={`${px(6)} ${px(3)}`} pointerEvents="none" />
            <line
              {...guideLine(g)}
              data-guide={g.id}
              stroke="transparent"
              strokeWidth={px(9)}
              style={{
                pointerEvents: guideInteractive ? 'stroke' : 'none',
                cursor: g.axis === 'x' ? 'ew-resize' : 'ns-resize',
                touchAction: 'none',
              }}
              onPointerDown={(e) => onGuideDown(e, g)}
              onPointerMove={(e) => onGuideMove(e, g)}
              onPointerUp={(e) => onGuideUp(e, g)}
              onPointerCancel={() => setGuideDrag(null)}
              onDoubleClick={() => guideInteractive && store().removeGuide(g.id)}
            >
              <title>Hjælpelinje – træk for at flytte, træk ud af siden eller dobbeltklik for at slette</title>
            </line>
          </g>
        ))}

        {[...pageMeasurements, ...(draftMeasurement ? [draftMeasurement] : [])].map((m) => {
          const selected = m.id === selectedId;
          const points = m.points.map((p) => `${p.x},${p.y}`).join(' ');
          const common = {
            fill: m.kind === 'area' ? `${m.color}1F` : 'none',
            stroke: m.color,
            strokeWidth: selected ? stroke * 1.8 : stroke,
            strokeLinejoin: 'round' as const,
            strokeLinecap: 'round' as const,
            strokeDasharray: m.id === 'draft' ? `${px(5)} ${px(3)}` : undefined,
            pointerEvents: 'none' as const,
          };
          return (
            <g key={m.id}>
              {m.kind === 'area' ? <polygon points={points} {...common} /> : <polyline points={points} {...common} />}
              {m.points.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r={vertexR} fill="white" stroke={m.color} strokeWidth={px(1.2)} pointerEvents="none" />
              ))}
            </g>
          );
        })}

        {/* Kalibreringslinjen bliver stående, mens dialogen er åben. */}
        {pending !== null && draft.points.length === 2 && (
          <line
            x1={draft.points[0]!.x}
            y1={draft.points[0]!.y}
            x2={draft.points[1]!.x}
            y2={draft.points[1]!.y}
            stroke={CALIBRATE_COLOR}
            strokeWidth={stroke * 1.5}
            pointerEvents="none"
          />
        )}

        {interactive && draft.cursor && draft.snap.length > 0 && !draft.snap.every((k) => k === 'angle') && (
          <rect
            x={draft.cursor.x - px(5)}
            y={draft.cursor.y - px(5)}
            width={px(10)}
            height={px(10)}
            fill="none"
            stroke={draft.snap.includes('vertex') ? MEASURE_COLOR : GUIDE_COLOR}
            strokeWidth={px(1.5)}
            pointerEvents="none"
          />
        )}
      </g>

      {/* Etiketter tegnes i visningsrum, så teksten altid står lodret. */}
      {labels.map((m) => {
        const text = measurementLabel(m, scale);
        const anchor = apply(matrix, labelAnchor(m));
        const width = text.length * fontSize * 0.58 + px(10);
        const height = fontSize * 1.6;
        // Flyt etiketten opad, til den ikke dækker en tidligere etiket.
        const at = { ...anchor };
        for (let guard = 0; guard < 12; guard += 1) {
          const top = at.y - height - px(4);
          const hit = placed.some(
            (r) => at.x - width / 2 < r.x + r.width && at.x + width / 2 > r.x && top < r.y + r.height && top + height > r.y,
          );
          if (!hit) break;
          at.y -= height + px(3);
        }
        placed.push({ x: at.x - width / 2, y: at.y - height - px(4), width, height });
        const selected = m.id === selectedId;
        const clickable = measureTool === null && activeTool === 'select' && m.id !== 'draft';
        return (
          <g
            key={`label-${m.id}`}
            data-measurement={m.id}
            style={{ pointerEvents: clickable ? 'all' : 'none', cursor: clickable ? 'pointer' : undefined }}
            onPointerDown={(e) => {
              if (!clickable || !isCurrent()) return;
              e.stopPropagation();
              store().selectMeasurement(selected ? null : m.id);
            }}
          >
            <rect
              x={at.x - width / 2}
              y={at.y - height - px(4)}
              width={width}
              height={height}
              rx={px(3)}
              fill={selected ? m.color : 'white'}
              stroke={m.color}
              strokeWidth={px(1)}
              opacity={0.95}
            />
            <text
              x={at.x}
              y={at.y - px(4) - height / 2}
              fontSize={fontSize}
              fontFamily="Inter, system-ui, sans-serif"
              fontWeight={600}
              textAnchor="middle"
              dominantBaseline="central"
              fill={selected ? 'white' : m.color}
            >
              {text}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
