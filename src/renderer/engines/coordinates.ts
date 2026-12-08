import type { PageRotation, PdfPoint, PdfRect } from '../../shared/types';

export type Box = PdfRect;
export interface PageGeometry {
  /** Native PDF user-space units, including a possibly non-zero origin. */
  media: Box;
  unit: number;
  /** Visible crop in unrotated physical points relative to the MediaBox top left. */
  view: Box;
}

export function rotationOf(angle: number): PageRotation {
  const value = ((angle % 360) + 360) % 360;
  if (value === 0 || value === 90 || value === 180 || value === 270) return value;
  throw new Error('Ugyldig siderotation.');
}

export function toPdfLib(p: PdfPoint, { media, unit }: PageGeometry): PdfPoint {
  return { x: media.x + p.x / unit, y: media.y + media.height - p.y / unit };
}

export function fromPdfLib(p: PdfPoint, { media, unit }: Pick<PageGeometry, 'media' | 'unit'>): PdfPoint {
  return { x: (p.x - media.x) * unit, y: (media.y + media.height - p.y) * unit };
}

/** Matrix from stored points to displayed points. SVG uses the same matrix. */
export function pageMatrix(box: Box, rotation: PageRotation): [number, number, number, number, number, number] {
  const { x, y, width, height } = box;
  switch (rotation) {
    case 0:
      return [1, 0, 0, 1, -x, -y];
    case 90:
      return [0, 1, -1, 0, height + y, -x];
    case 180:
      return [-1, 0, 0, -1, width + x, height + y];
    case 270:
      return [0, -1, 1, 0, -y, width + x];
  }
}

export function displaySize(box: Box, rotation: PageRotation) {
  return rotation % 180 === 0
    ? { width: box.width, height: box.height }
    : { width: box.height, height: box.width };
}

/** CSS pixels when dpr=1 (pointer events), backing pixels when dpr=devicePixelRatio. */
export function pdfToScreen(p: PdfPoint, box: Box, rotation: PageRotation, zoom: number, dpr = 1): PdfPoint {
  const [a, b, c, d, e, f] = pageMatrix(box, rotation);
  const scale = zoom * (96 / 72) * dpr;
  return { x: (a * p.x + c * p.y + e) * scale, y: (b * p.x + d * p.y + f) * scale };
}

export function screenToPdf(p: PdfPoint, box: Box, rotation: PageRotation, zoom: number, dpr = 1): PdfPoint {
  const [a, b, c, d, e, f] = pageMatrix(box, rotation);
  const scale = zoom * (96 / 72) * dpr;
  const x = p.x / scale - e;
  const y = p.y / scale - f;
  return { x: a * x + b * y, y: c * x + d * y };
}
