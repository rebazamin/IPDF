/**
 * Eksisterende tekst i PDF'en: linjer med position, størrelse og font, så
 * "Rediger PDF" kan klikke direkte på en tekst og erstatte den med samme udseende.
 * Alle koordinater er lagrede koordinater (PDF-punkter, urotereret side, y nedad).
 */
import type { HexColor, PageRotation, PdfPoint } from '../../shared/types';
import { fromPdfLib, type Box } from './coordinates';
import type { LoadedDocument } from './document';
import { registerEmbeddedFont, traitsFromName, type StandardFamily } from './fonts';

export interface TextLine {
  str: string;
  /** Akse-rettet rektangel i lagrede koordinater (til klik og dækfelt). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Skriftstørrelse i lagrede punkter. */
  fontSize: number;
  /** pdf.js-intern font-id (fx "g_d0_f1"). */
  fontId: string;
  /** Tekstens retning i PDF'en (grader mod uret). */
  rotation: PageRotation;
}

interface TextItemLike {
  str: string;
  transform: number[];
  width: number;
  height: number;
  fontName: string;
  hasEOL?: boolean;
}

interface Run {
  str: string;
  fontId: string;
  size: number;
  rotation: PageRotation;
  /** Position langs teksten (t) og på tværs (n) i PDF-rum, målt i tekstens egen retning. */
  t: number;
  n: number;
  length: number;
  origin: { x: number; y: number };
}

const cache = new WeakMap<LoadedDocument, Map<number, Promise<TextLine[]>>>();

function isTextItem(item: unknown): item is TextItemLike {
  return typeof item === 'object' && item !== null && 'str' in item && 'transform' in item;
}

function axisAngle(a: number, b: number): PageRotation | null {
  const deg = (Math.atan2(b, a) * 180) / Math.PI;
  const snapped = Math.round(deg / 90) * 90;
  if (Math.abs(deg - snapped) > 1) return null; // skrå tekst understøttes ikke
  const r = ((snapped % 360) + 360) % 360;
  return r === 90 || r === 180 || r === 270 ? r : 0;
}

async function extract(loaded: LoadedDocument, pageNumber: number): Promise<TextLine[]> {
  const page = await loaded.pdf.getPage(pageNumber);
  const geometry = loaded.geometry[pageNumber - 1]!;
  const content = await page.getTextContent();
  const runs: Run[] = [];
  for (const item of content.items) {
    if (!isTextItem(item) || item.str.trim().length === 0) continue;
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = item.transform;
    const rotation = axisAngle(a, b);
    if (rotation === null) continue;
    const rad = (rotation * Math.PI) / 180;
    const u = { x: Math.cos(rad), y: Math.sin(rad) }; // læseretning (PDF, y op)
    const v = { x: -u.y, y: u.x }; // "op" for teksten
    runs.push({
      str: item.str,
      fontId: item.fontName,
      size: Math.hypot(c, d),
      rotation,
      t: e * u.x + f * u.y,
      n: e * v.x + f * v.y,
      length: Math.max(0.5, item.width),
      origin: { x: e, y: f },
    });
  }
  // Saml stykker på samme linje (samme retning, font og grundlinje) til én redigerbar linje.
  runs.sort((p, q) => p.rotation - q.rotation || (Math.abs(p.n - q.n) < p.size * 0.2 ? p.t - q.t : q.n - p.n));
  const merged: Run[] = [];
  for (const run of runs) {
    const last = merged.at(-1);
    const gap = last ? run.t - (last.t + last.length) : Infinity;
    if (
      last &&
      last.rotation === run.rotation &&
      last.fontId === run.fontId &&
      Math.abs(last.size - run.size) < 0.5 &&
      Math.abs(last.n - run.n) < run.size * 0.2 &&
      gap > -run.size * 0.3 &&
      gap < run.size * 0.6
    ) {
      const space = gap > run.size * 0.12 && !last.str.endsWith(' ') && !run.str.startsWith(' ') ? ' ' : '';
      last.str += space + run.str;
      last.length = run.t + run.length - last.t;
    } else {
      merged.push({ ...run });
    }
  }
  return merged.map((run) => {
    const rad = (run.rotation * Math.PI) / 180;
    const u = { x: Math.cos(rad), y: Math.sin(rad) };
    const v = { x: -u.y, y: u.x };
    const descent = run.size * 0.26;
    const ascent = run.size * 0.86;
    const corners = [
      { x: run.origin.x - v.x * descent, y: run.origin.y - v.y * descent },
      { x: run.origin.x - v.x * descent + u.x * run.length, y: run.origin.y - v.y * descent + u.y * run.length },
      { x: run.origin.x + v.x * ascent + u.x * run.length, y: run.origin.y + v.y * ascent + u.y * run.length },
      { x: run.origin.x + v.x * ascent, y: run.origin.y + v.y * ascent },
    ].map((p) => fromPdfLib(p, geometry));
    const xs = corners.map((p) => p.x);
    const ys = corners.map((p) => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return {
      str: run.str.trim(),
      x,
      y,
      width: Math.max(...xs) - x,
      height: Math.max(...ys) - y,
      fontSize: run.size * geometry.unit,
      fontId: run.fontId,
      rotation: run.rotation,
    };
  });
}

export function textLines(loaded: LoadedDocument, pageNumber: number): Promise<TextLine[]> {
  let pages = cache.get(loaded);
  if (!pages) {
    pages = new Map();
    cache.set(loaded, pages);
  }
  let lines = pages.get(pageNumber);
  if (!lines) {
    lines = extract(loaded, pageNumber).catch(() => []);
    pages.set(pageNumber, lines);
  }
  return lines;
}

export function lineAt(lines: readonly TextLine[], p: PdfPoint): TextLine | null {
  return (
    lines.find((l) => p.x >= l.x - 1 && p.x <= l.x + l.width + 1 && p.y >= l.y - 1 && p.y <= l.y + l.height + 1) ?? null
  );
}

/** Nærmeste tekstlinje (til at arve font ved ny tekst). */
export function nearestLine(lines: readonly TextLine[], p: PdfPoint, maxDistance = 250): TextLine | null {
  let best: TextLine | null = null;
  let bestDistance = maxDistance;
  for (const l of lines) {
    const dx = Math.max(l.x - p.x, 0, p.x - (l.x + l.width));
    const dy = Math.max(l.y - p.y, 0, p.y - (l.y + l.height));
    const d = Math.hypot(dx, dy * 2);
    if (d < bestDistance) {
      bestDistance = d;
      best = l;
    }
  }
  return best;
}

export interface DetectedFont {
  fontFamily: string;
  fontWeight: 'normal' | 'bold';
  fontStyle: 'normal' | 'italic';
  /** Nærmeste standardfont (bruges hvis tegn mangler i den indlejrede font). */
  fallback: StandardFamily;
  name: string;
}

interface PdfJsFont {
  name?: string;
  data?: Uint8Array | null;
  bold?: boolean;
  italic?: boolean;
}

/** Finder fontens navn og stil og registrerer den indlejrede font, hvis den har data. */
export async function detectFont(loaded: LoadedDocument, pageNumber: number, line: TextLine): Promise<DetectedFont> {
  let font: PdfJsFont | null = null;
  try {
    const page = await loaded.pdf.getPage(pageNumber);
    const objs = page.commonObjs as { has(id: string): boolean; get(id: string): unknown };
    if (objs.has(line.fontId)) font = objs.get(line.fontId) as PdfJsFont;
  } catch {
    font = null;
  }
  const name = font?.name ?? 'Helvetica';
  const traits = traitsFromName(name, { bold: font?.bold, italic: font?.italic });
  const base = {
    fontWeight: traits.bold ? ('bold' as const) : ('normal' as const),
    fontStyle: traits.italic ? ('italic' as const) : ('normal' as const),
    fallback: traits.family,
    name,
  };
  // Arial/Helvetica, Times og Courier findes som PDF-standardfonte: gem som søgbar tekst.
  const clean = name.replace(/^[A-Z]{6}\+/, '').toLowerCase().replace(/[\s_-]/g, '');
  if (/^(arial(?!narrow)|helvetica|times|timesnewroman|courier|couriernew)/.test(clean)) {
    return { ...base, fontFamily: traits.family };
  }
  if (font?.data && font.data.byteLength > 0) {
    const lines = await textLines(loaded, pageNumber);
    const chars = lines.filter((l) => l.fontId === line.fontId).flatMap((l) => Array.from(l.str));
    const family = await registerEmbeddedFont(name, font.data, chars, { bold: font.bold, italic: font.italic });
    // Den indlejrede font har allerede vægt/stil indbygget.
    if (family) return { ...base, fontFamily: family, fontWeight: 'normal', fontStyle: 'normal' };
  }
  return { ...base, fontFamily: traits.family };
}

function hex(r: number, g: number, b: number): HexColor {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/**
 * Aflæser tekstfarve og baggrundsfarve fra den tegnede side (canvas).
 * Baggrund = hyppigste farve langs kanten af feltet; tekst = farven længst fra baggrunden.
 */
export function sampleColors(
  canvas: HTMLCanvasElement | null,
  view: Box,
  rect: { x: number; y: number; width: number; height: number },
): { text: HexColor; background: HexColor } {
  const fallback = { text: '#000000' as HexColor, background: '#FFFFFF' as HexColor };
  if (canvas === null || canvas.width === 0) return fallback;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return fallback;
  const sx = canvas.width / view.width;
  const sy = canvas.height / view.height;
  const left = Math.max(0, Math.floor((rect.x - view.x) * sx) - 2);
  const top = Math.max(0, Math.floor((rect.y - view.y) * sy) - 2);
  const width = Math.min(canvas.width - left, Math.ceil(rect.width * sx) + 4);
  const height = Math.min(canvas.height - top, Math.ceil(rect.height * sy) + 4);
  if (width <= 0 || height <= 0) return fallback;
  let pixels: Uint8ClampedArray;
  try {
    pixels = ctx.getImageData(left, top, width, height).data;
  } catch {
    return fallback;
  }
  const counts = new Map<number, number>();
  const at = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return [pixels[i] ?? 255, pixels[i + 1] ?? 255, pixels[i + 2] ?? 255] as const;
  };
  const key = (r: number, g: number, b: number) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
  for (let x = 0; x < width; x += 1) {
    for (const y of [0, height - 1]) {
      const [r, g, b] = at(x, y);
      counts.set(key(r, g, b), (counts.get(key(r, g, b)) ?? 0) + 1);
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (const x of [0, width - 1]) {
      const [r, g, b] = at(x, y);
      counts.set(key(r, g, b), (counts.get(key(r, g, b)) ?? 0) + 1);
    }
  }
  const bgKey = [...counts.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] ?? key(255, 255, 255);
  const bg = [((bgKey >> 10) & 31) * 8 + 4, ((bgKey >> 5) & 31) * 8 + 4, (bgKey & 31) * 8 + 4] as const;
  const scored: Array<{ d: number; c: readonly [number, number, number] }> = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const c = at(x, y);
      scored.push({ d: Math.hypot(c[0] - bg[0], c[1] - bg[1], c[2] - bg[2]), c });
    }
  }
  scored.sort((p, q) => q.d - p.d);
  const top5 = scored.slice(0, Math.max(1, Math.floor(scored.length * 0.03)));
  let r = 0;
  let g = 0;
  let b = 0;
  for (const v of top5) {
    r += v.c[0];
    g += v.c[1];
    b += v.c[2];
  }
  const n = Math.max(1, top5.length);
  const text = (top5[0]?.d ?? 0) < 40 ? (bg[0] + bg[1] + bg[2] > 384 ? '#000000' : '#FFFFFF') : hex(r / n, g / n, b / n);
  // Snap næsten-hvid baggrund til ren hvid.
  const background = bg[0] > 244 && bg[1] > 244 && bg[2] > 244 ? '#FFFFFF' : hex(bg[0], bg[1], bg[2]);
  return { text: text as HexColor, background: background as HexColor };
}
