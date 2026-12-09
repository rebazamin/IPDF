/**
 * Ren geometri for Mål & Præcision: længder, arealer, målestok, linealinddeling,
 * snap og konvertering af målinger til almindelige annotationer ved eksport.
 * Alle punkter er i det lagrede koordinatsystem (PDF-punkter, urotereret side).
 */
import type {
  DrawingScale,
  LengthUnit,
  PageRotation,
  PdfAnnotation,
  PdfDocumentState,
  PdfGuide,
  PdfMeasurement,
  PdfPoint,
} from '../../shared/types';
import { displaySize, pageMatrix, type Box } from './coordinates';

/** Papir-millimeter pr. PDF-punkt (1 pt = 1/72 tomme). */
export const PAPER_MM_PER_POINT = 25.4 / 72;

export const SCALE_PRESETS: readonly number[] = [1, 2, 5, 10, 20, 25, 50, 75, 100, 200, 250, 500, 1000, 2000, 5000];

const UNIT_MM: Readonly<Record<LengthUnit, number>> = { mm: 1, cm: 10, m: 1000 };

export function presetScale(ratio: number, unit: LengthUnit): DrawingScale {
  return { mmPerPoint: PAPER_MM_PER_POINT * ratio, label: `1:${ratio}`, unit };
}

/** Målestoksforhold (fx 100 for 1:100), afrundet. */
export function scaleRatio(scale: DrawingScale): number {
  return scale.mmPerPoint / PAPER_MM_PER_POINT;
}

/** Ny målestok ud fra en kendt længde: `lengthPt` på siden svarer til `realMm` i virkeligheden. */
export function calibratedScale(lengthPt: number, realMm: number, unit: LengthUnit): DrawingScale {
  if (!(lengthPt > 0) || !(realMm > 0)) throw new Error('Længden skal være større end 0.');
  const mmPerPoint = realMm / lengthPt;
  const ratio = mmPerPoint / PAPER_MM_PER_POINT;
  const rounded = ratio >= 10 ? Math.round(ratio) : Math.round(ratio * 10) / 10;
  return { mmPerPoint, label: `Kalibreret ≈ 1:${rounded.toLocaleString('da-DK')}`, unit };
}

/* ------------------------------------------------------------------ */
/* Geometri                                                            */
/* ------------------------------------------------------------------ */

export function distance(a: PdfPoint, b: PdfPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function polylineLength(points: readonly PdfPoint[], closed = false): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += distance(points[i - 1]!, points[i]!);
  if (closed && points.length > 2) total += distance(points.at(-1)!, points[0]!);
  return total;
}

/** Polygonareal (shoelace), altid positivt. */
export function polygonArea(points: readonly PdfPoint[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** Tyngdepunkt for polygon; gennemsnit som fallback for degenererede former. */
export function centroid(points: readonly PdfPoint[]): PdfPoint {
  const area2 = points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length]!;
    return sum + (a.x * b.y - b.x * a.y);
  }, 0);
  if (points.length >= 3 && Math.abs(area2) > 1e-6) {
    let cx = 0;
    let cy = 0;
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length]!;
      const f = a.x * b.y - b.x * a.y;
      cx += (a.x + b.x) * f;
      cy += (a.y + b.y) * f;
    });
    return { x: cx / (3 * area2), y: cy / (3 * area2) };
  }
  const n = Math.max(1, points.length);
  return {
    x: points.reduce((s, p) => s + p.x, 0) / n,
    y: points.reduce((s, p) => s + p.y, 0) / n,
  };
}

/* ------------------------------------------------------------------ */
/* Formatering                                                         */
/* ------------------------------------------------------------------ */

const DECIMALS: Readonly<Record<LengthUnit, number>> = { mm: 0, cm: 1, m: 2 };

function number(value: number, decimals: number): string {
  return value.toLocaleString('da-DK', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function formatLength(mm: number, unit: LengthUnit): string {
  return `${number(mm / UNIT_MM[unit], DECIMALS[unit])} ${unit}`;
}

export function formatArea(mm2: number, unit: LengthUnit): string {
  const factor = UNIT_MM[unit] ** 2;
  return `${number(mm2 / factor, unit === 'mm' ? 0 : 2)} ${unit}²`;
}

export interface MeasurementValues {
  lengthMm: number;
  areaMm2: number | null;
}

export function measurementValues(m: PdfMeasurement, scale: DrawingScale): MeasurementValues {
  const closed = m.kind === 'area';
  return {
    lengthMm: polylineLength(m.points, closed) * scale.mmPerPoint,
    areaMm2: closed ? polygonArea(m.points) * scale.mmPerPoint ** 2 : null,
  };
}

export function measurementLabel(m: PdfMeasurement, scale: DrawingScale): string {
  const v = measurementValues(m, scale);
  if (m.kind === 'area') return `${formatArea(v.areaMm2 ?? 0, scale.unit)} · omkreds ${formatLength(v.lengthMm, scale.unit)}`;
  if (m.kind === 'perimeter') return `Længde ${formatLength(v.lengthMm, scale.unit)}`;
  return formatLength(v.lengthMm, scale.unit);
}

/** Punkt til etiketten: midten af længste segment (linjer) eller tyngdepunktet (areal). */
export function labelAnchor(m: PdfMeasurement): PdfPoint {
  if (m.kind === 'area') return centroid(m.points);
  let best = { a: m.points[0]!, b: m.points[1] ?? m.points[0]!, len: -1 };
  for (let i = 1; i < m.points.length; i += 1) {
    const a = m.points[i - 1]!;
    const b = m.points[i]!;
    const len = distance(a, b);
    if (len > best.len) best = { a, b, len };
  }
  return { x: (best.a.x + best.b.x) / 2, y: (best.a.y + best.b.y) / 2 };
}

/* ------------------------------------------------------------------ */
/* Lineal- og gitterinddeling                                          */
/* ------------------------------------------------------------------ */

/** Mindste "pæne" tal (1, 2, 5 × 10^n) der er ≥ value. */
export function niceStep(value: number): number {
  const exp = Math.floor(Math.log10(Math.max(value, 1e-9)));
  const base = 10 ** exp;
  for (const m of [1, 2, 5, 10]) if (m * base >= value - 1e-12) return m * base;
  return 10 * base;
}

export interface RulerDivision {
  /** Afstand mellem hovedstreger i PDF-punkter. */
  majorPt: number;
  /** Afstand mellem hovedstreger i virkelige mm. */
  majorMm: number;
  minorPt: number;
}

/** Vælger en inddeling, så hovedstreger står mindst `minMajorPx` fra hinanden på skærmen. */
export function rulerDivision(scale: DrawingScale, pxPerPoint: number, minMajorPx = 56): RulerDivision {
  const mmPerPx = scale.mmPerPoint / pxPerPoint;
  const majorMm = niceStep(minMajorPx * mmPerPx);
  const majorPt = majorMm / scale.mmPerPoint;
  const mantissa = Math.round(majorMm / 10 ** Math.floor(Math.log10(majorMm)));
  return { majorMm, majorPt, minorPt: majorPt / (mantissa === 2 ? 4 : 5) };
}

/** Tal til en lineal: ingen enhed, så få decimaler som muligt. */
export function rulerNumber(mm: number, unit: LengthUnit): string {
  const value = mm / UNIT_MM[unit];
  const decimals = Math.abs(value - Math.round(value)) < 1e-9 ? 0 : value < 1 ? 2 : 1;
  return number(value, decimals);
}

/* ------------------------------------------------------------------ */
/* Sidegeometri                                                        */
/* ------------------------------------------------------------------ */

/** Lagret punkt for visningens øverste venstre hjørne (lineal-nulpunkt). */
export function displayOrigin(box: Box, rotation: PageRotation): PdfPoint {
  return displayToStored({ x: 0, y: 0 }, box, rotation);
}

/** Visningspunkt i PDF-punkter (efter rotation) → lagret punkt. */
export function displayToStored(p: PdfPoint, box: Box, rotation: PageRotation): PdfPoint {
  const [a, b, c, d, e, f] = pageMatrix(box, rotation);
  const x = p.x - e;
  const y = p.y - f;
  // Matricen er ortogonal (rotation), så den inverse er den transponerede.
  return { x: a * x + b * y, y: c * x + d * y };
}

/** Brøkdel af den viste side (0–1) → hjælpelinje i lagrede koordinater. */
export function guideFromDisplay(
  orientation: 'horizontal' | 'vertical',
  fraction: number,
  box: Box,
  rotation: PageRotation,
): Pick<PdfGuide, 'axis' | 'position'> {
  const size = displaySize(box, rotation);
  const p =
    orientation === 'horizontal'
      ? displayToStored({ x: 0, y: fraction * size.height }, box, rotation)
      : displayToStored({ x: fraction * size.width, y: 0 }, box, rotation);
  const sideways = rotation === 90 || rotation === 270;
  const axis: PdfGuide['axis'] = (orientation === 'horizontal') !== sideways ? 'y' : 'x';
  return { axis, position: axis === 'x' ? p.x : p.y };
}

/* ------------------------------------------------------------------ */
/* Snap                                                                */
/* ------------------------------------------------------------------ */

export type SnapKind = 'vertex' | 'guide' | 'grid' | 'angle';

export interface SnapContext {
  guides: readonly PdfGuide[];
  vertices: readonly PdfPoint[];
  /** null = gitter slået fra. */
  grid: { origin: PdfPoint; step: number } | null;
  /** Tolerance i PDF-punkter. */
  tolerance: number;
}

export interface SnapResult {
  point: PdfPoint;
  kinds: SnapKind[];
}

function nearestGridLine(value: number, origin: number, step: number): number {
  return origin + Math.round((value - origin) / step) * step;
}

/**
 * Fastgør et punkt. Rækkefølge: eksisterende hjørnepunkter > hjælpelinjer > gitter.
 * Med `angleFrom` låses retningen til nærmeste 45° (Shift).
 */
export function snapPoint(raw: PdfPoint, ctx: SnapContext, angleFrom: PdfPoint | null = null): SnapResult {
  let p = raw;
  const kinds: SnapKind[] = [];

  if (angleFrom !== null) {
    const dx = p.x - angleFrom.x;
    const dy = p.y - angleFrom.y;
    const length = Math.hypot(dx, dy);
    if (length > 0) {
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      p = { x: angleFrom.x + Math.cos(angle) * length, y: angleFrom.y + Math.sin(angle) * length };
      kinds.push('angle');
    }
  }

  let bestVertex: PdfPoint | null = null;
  let bestDistance = ctx.tolerance;
  for (const v of ctx.vertices) {
    const d = distance(v, p);
    if (d <= bestDistance) {
      bestDistance = d;
      bestVertex = v;
    }
  }
  if (bestVertex !== null) return { point: { ...bestVertex }, kinds: ['vertex'] };

  let { x, y } = p;
  let snappedX = false;
  let snappedY = false;
  for (const guide of ctx.guides) {
    if (guide.axis === 'x' && Math.abs(guide.position - p.x) <= ctx.tolerance && !snappedX) {
      x = guide.position;
      snappedX = true;
    }
    if (guide.axis === 'y' && Math.abs(guide.position - p.y) <= ctx.tolerance && !snappedY) {
      y = guide.position;
      snappedY = true;
    }
  }
  if (snappedX || snappedY) kinds.push('guide');

  if (ctx.grid !== null && ctx.grid.step > 0) {
    const gx = nearestGridLine(p.x, ctx.grid.origin.x, ctx.grid.step);
    const gy = nearestGridLine(p.y, ctx.grid.origin.y, ctx.grid.step);
    let used = false;
    if (!snappedX && Math.abs(gx - p.x) <= ctx.tolerance) {
      x = gx;
      used = true;
    }
    if (!snappedY && Math.abs(gy - p.y) <= ctx.tolerance) {
      y = gy;
      used = true;
    }
    if (used) kinds.push('grid');
  }
  return { point: { x, y }, kinds };
}

/* ------------------------------------------------------------------ */
/* Eksport                                                             */
/* ------------------------------------------------------------------ */

const LABEL_FONT_SIZE = 9;

function bounds(points: readonly PdfPoint[]) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(1, Math.max(...xs) - x), height: Math.max(1, Math.max(...ys) - y) };
}

/**
 * Målinger som almindelige annotationer (streg + tekst), så de brændes ind i
 * PDF'en af den eksisterende eksport-motor. Ren funktion – ændrer ikke state.
 */
export function measurementsToAnnotations(state: Pick<PdfDocumentState, 'measurements' | 'scale'>): PdfAnnotation[] {
  const result: PdfAnnotation[] = [];
  for (const m of state.measurements) {
    if (m.points.length < 2) continue;
    const points = m.kind === 'area' ? [...m.points, m.points[0]!] : m.points;
    result.push({
      id: `${m.id}-line`,
      type: 'draw',
      pageNumber: m.pageNumber,
      ...bounds(points),
      color: m.color,
      strokeWidth: 1.2,
      points,
    });
    const label = measurementLabel(m, state.scale);
    const anchor = labelAnchor(m);
    const width = label.length * LABEL_FONT_SIZE * 0.56 + 6;
    const height = LABEL_FONT_SIZE * 1.5;
    result.push({
      id: `${m.id}-label`,
      type: 'text',
      pageNumber: m.pageNumber,
      x: anchor.x - width / 2,
      y: anchor.y - height - 2,
      width,
      height,
      color: m.color,
      strokeWidth: 0,
      fontSize: LABEL_FONT_SIZE,
      content: label,
    });
  }
  return result;
}
