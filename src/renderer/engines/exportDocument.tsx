import {
  clip,
  degrees,
  endPath,
  LineCapStyle,
  PDFDocument,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  StandardFonts,
  type PDFPage,
  type PDFFont,
} from 'pdf-lib';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PdfAnnotation, PdfDocumentState } from '../../shared/types';
import { Artwork } from './Artwork';
import { acquireDocument, type LoadedDocument } from './document';
import { toPdfLib, type Box, type PageGeometry } from './coordinates';
import { measurementsToAnnotations } from './measure';
import { baselineOffset, canvasFont, frameToStored, pdfStandardFont, textFrame, textPadding } from './fonts';

function canvasFor(box: Box) {
  // 216 dpi for ordinary pages. Bound memory and dimensions for plan drawings.
  const scale = Math.min(
    3,
    8192 / Math.max(box.width, box.height),
    Math.sqrt(16_000_000 / (box.width * box.height)),
  );
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(box.width * scale);
  canvas.height = Math.ceil(box.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.width || !canvas.height) throw new Error('Ugyldig størrelse til PDF-eksport.');
  return { canvas, ctx, scale };
}

async function png(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Kunne ikke eksportere sidebilledet.'))),
      'image/png',
    ),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

function hexToRgb(color: string) {
  const v = color.substring(1);
  const ch = (o: number) => parseInt(v.slice(o, o + 2), 16) / 255;
  return rgb(ch(0), ch(2), ch(4));
}

/** Tekst tegnes direkte på canvas, så også dokumentets egne (indlejrede) fonte bruges. */
async function paintText(ctx: CanvasRenderingContext2D, a: PdfAnnotation, box: Box, scale: number) {
  const size = a.fontSize ?? 14;
  const fontSpec = canvasFont(a, size * scale);
  try {
    await document.fonts.load(fontSpec, a.content ?? '');
  } catch {
    // Falder tilbage til systemets font.
  }
  const left = (a.x - box.x) * scale;
  const top = (a.y - box.y) * scale;
  const frame = textFrame(a);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, a.width * scale, a.height * scale);
  ctx.clip();
  if (a.background) {
    ctx.fillStyle = a.background;
    ctx.fillRect(left, top, a.width * scale, a.height * scale);
  }
  // Tegn i tekstens egen (evt. drejede) ramme.
  ctx.translate((frame.corner.x - box.x) * scale, (frame.corner.y - box.y) * scale);
  ctx.rotate((-frame.angle * Math.PI) / 180);
  if (a.type === 'form-text') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, frame.length * scale, frame.depth * scale);
    ctx.strokeStyle = a.color;
    ctx.lineWidth = scale;
    ctx.strokeRect(scale / 2, scale / 2, frame.length * scale - scale, frame.depth * scale - scale);
  }
  ctx.font = fontSpec;
  ctx.fillStyle = a.color;
  ctx.textBaseline = 'alphabetic';
  (a.content ?? '').split(/\r?\n/).forEach((line, i) => {
    ctx.fillText(line, textPadding(a) * scale, baselineOffset(size, i, a) * scale);
  });
  ctx.restore();
}

async function paint(ctx: CanvasRenderingContext2D, a: PdfAnnotation, box: Box, scale: number) {
  if (a.type === 'text' || a.type === 'form-text') {
    await paintText(ctx, a, box, scale);
    return;
  }
  const margin = Math.max(1, a.strokeWidth);
  const bounds = {
    x: a.x - margin,
    y: a.y - margin,
    width: a.width + 2 * margin,
    height: a.height + 2 * margin,
  };
  const svg = renderToStaticMarkup(
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={Math.ceil(bounds.width * scale)}
      height={Math.ceil(bounds.height * scale)}
      viewBox={[bounds.x, bounds.y, bounds.width, bounds.height].join(' ')}
      preserveAspectRatio="none"
    >
      <Artwork a={a} />
    </svg>,
  );
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await image.decode();
  ctx.drawImage(
    image,
    (bounds.x - box.x) * scale,
    (bounds.y - box.y) * scale,
    bounds.width * scale,
    bounds.height * scale,
  );
}

async function stamp(doc: PDFDocument, page: PDFPage, g: PageGeometry, a: PdfAnnotation) {
  const pad = Math.max(1, a.strokeWidth);
  const box = { x: a.x - pad, y: a.y - pad, width: a.width + 2 * pad, height: a.height + 2 * pad };
  const { canvas, ctx, scale } = canvasFor(box);
  try {
    await paint(ctx, a, box, scale);
    const image = await doc.embedPng(await png(canvas));
    const height = canvas.height / scale;
    page.drawImage(image, {
      ...toPdfLib({ x: box.x, y: box.y + height }, g),
      width: canvas.width / scale / g.unit,
      height: height / g.unit,
    });
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** Keep ordinary strokes and encodable text as PDF graphics. Raster stamps
 * preserve browser font shaping for other scripts and user-supplied images. */
async function drawAnnotation(
  doc: PDFDocument,
  page: PDFPage,
  g: PageGeometry,
  a: PdfAnnotation,
  font: (name: StandardFonts) => PDFFont,
) {
  const pos = toPdfLib({ x: a.x, y: a.y + a.height }, g);
  const rect = { ...pos, width: a.width / g.unit, height: a.height / g.unit };
  const rgba = a.color.substring(1);
  const channel = (offset: number) => parseInt(rgba.slice(offset, offset + 2), 16) / 255;
  const color = rgb(channel(0), channel(2), channel(4));
  const opacity = rgba.length === 8 ? channel(6) : 1;
  if (a.type === 'highlight') {
    page.drawRectangle({ ...rect, color, opacity });
    return;
  }
  if ((a.type === 'draw' || a.type === 'signature') && a.points?.length && !a.content) {
    const first = a.points[0]!;
    if (a.points.length === 1) {
      page.drawCircle({ ...toPdfLib(first, g), size: a.strokeWidth / (2 * g.unit), color, opacity });
    } else {
      const path = a.points.map((pt, i) => (i ? 'L' : 'M') + pt.x + ' ' + pt.y).join(' ');
      page.drawSvgPath(path, {
        ...toPdfLib({ x: 0, y: 0 }, g),
        scale: 1 / g.unit,
        borderWidth: a.strokeWidth / g.unit,
        borderColor: color,
        borderOpacity: opacity,
        borderLineCap: LineCapStyle.Round,
      });
    }
    return;
  }
  const standard = a.type === 'text' || a.type === 'form-text' ? pdfStandardFont(a) : null;
  if (standard !== null) {
    const lines = (a.content ?? '').split(/\r?\n/);
    const face = font(standard);
    const chars = new Set(face.getCharacterSet());
    if (lines.every((line) => Array.from(line).every((char) => chars.has(char.codePointAt(0)!)))) {
      page.pushOperators(
        pushGraphicsState(),
        rectangle(rect.x, rect.y, rect.width, rect.height),
        clip(),
        endPath(),
      );
      if (a.background) page.drawRectangle({ ...rect, color: hexToRgb(a.background) });
      if (a.type === 'form-text')
        page.drawRectangle({ ...rect, color: rgb(1, 1, 1), borderColor: color, borderWidth: 1 / g.unit });
      const size = a.fontSize ?? 14;
      const frame = textFrame(a);
      lines.forEach((line, i) =>
        page.drawText(line, {
          ...toPdfLib(frameToStored(frame, { x: textPadding(a), y: baselineOffset(size, i, a) }), g),
          rotate: degrees(frame.angle),
          size: size / g.unit,
          font: face,
          color,
          opacity,
        }),
      );
      page.pushOperators(popGraphicsState());
      return;
    }
  }
  await stamp(doc, page, g, a);
}

async function flattened(doc: PDFDocument, loaded: LoadedDocument, state: PdfDocumentState) {
  for (const info of state.pages.filter((p) => !p.isDeleted)) {
    const source = await loaded.pdf.getPage(info.pageNumber);
    const g = loaded.geometry[info.pageNumber - 1]!;
    const box = info.cropBox ?? g.view;
    const { canvas, ctx, scale } = canvasFor(box);
    try {
      const viewport = source.getViewport({
        scale,
        rotation: 0,
        offsetX: (g.view.x - box.x) * scale,
        offsetY: (g.view.y - box.y) * scale,
      });
      await source.render({ canvas, viewport, background: 'white' }).promise;
      const annotations = state.annotations.filter((a) => a.pageNumber === info.pageNumber);
      for (const a of annotations) if (a.type !== 'redact') await paint(ctx, a, box, scale);
      for (const a of annotations) {
        if (a.type !== 'redact') continue;
        if (![a.x, a.y, a.width, a.height].every(Number.isFinite) || a.width <= 0 || a.height <= 0)
          throw new Error('Bortredigeringen har ugyldige mål.');
        const left = Math.floor((a.x - box.x) * scale),
          top = Math.floor((a.y - box.y) * scale);
        ctx.fillStyle = '#000000';
        ctx.fillRect(
          left,
          top,
          Math.ceil((a.x + a.width - box.x) * scale) - left,
          Math.ceil((a.y + a.height - box.y) * scale) - top,
        );
      }
      // Embed only the final opaque pixels. No original page, image, text,
      // interactive field, metadata or attachment is imported into this PDF.
      const page = doc.addPage([box.width, box.height]);
      page.drawImage(await doc.embedPng(await png(canvas)), {
        x: 0,
        y: box.height - canvas.height / scale,
        width: canvas.width / scale,
        height: canvas.height / scale,
      });
      page.setRotation(degrees(info.rotation));
    } finally {
      canvas.width = canvas.height = 0;
    }
  }
}

export async function exportDocument(data: Uint8Array, input: PdfDocumentState): Promise<Uint8Array> {
  // Målinger brændes ind som almindelige streger og tekst (se measure.ts).
  const state: PdfDocumentState = {
    ...input,
    annotations: [...input.annotations, ...measurementsToAnnotations(input)],
  };
  if (!state.pages.some((p) => !p.isDeleted)) throw new Error('Behold mindst én side før du gemmer.');
  const lease = acquireDocument(data);
  try {
    const loaded = await lease.ready;
    if (state.annotations.some((a) => a.type === 'redact')) {
      const clean = await PDFDocument.create();
      await flattened(clean, loaded, state);
      return await clean.save();
    }
    if (
      state.annotations.length === 0 &&
      state.pages.every(
        (p, i) => p.pageNumber === i + 1 && !p.isDeleted && !p.cropBox && p.rotation === loaded.pages[i]?.rotation,
      ) &&
      state.pages.length === loaded.pages.length
    )
      return data;
    const original = await PDFDocument.load(data, { updateMetadata: false });
    const fonts = new Map<StandardFonts, PDFFont>();
    const font = (name: StandardFonts) => {
      let face = fonts.get(name);
      if (!face) {
        face = original.embedStandardFont(name);
        fonts.set(name, face);
      }
      return face;
    };
    for (const info of state.pages) {
      if (info.isDeleted) continue;
      const page = original.getPage(info.pageNumber - 1);
      const geometry = loaded.geometry[info.pageNumber - 1]!;
      page.setRotation(degrees(info.rotation));
      if (info.cropBox) {
        const b = info.cropBox;
        const p = toPdfLib({ x: b.x, y: b.y + b.height }, geometry);
        page.setCropBox(p.x, p.y, b.width / geometry.unit, b.height / geometry.unit);
      }
      for (const a of state.annotations.filter((a) => a.pageNumber === info.pageNumber))
        await drawAnnotation(original, page, geometry, a, font);
    }
    // Rækkefølge og sletning: genopbyg sidetræet i den viste rækkefølge.
    const kept = state.pages.filter((p) => !p.isDeleted);
    const unchanged = kept.length === original.getPageCount() && kept.every((p, i) => p.pageNumber === i + 1);
    if (!unchanged) {
      const ordered = kept.map((info) => original.getPage(info.pageNumber - 1));
      for (let i = original.getPageCount() - 1; i >= 0; i -= 1) original.removePage(i);
      for (const page of ordered) original.addPage(page);
    }
    return await original.save();
  } finally {
    lease.release();
  }
}
