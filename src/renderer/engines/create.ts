/**
 * Opret PDF og Konvertér billeder til PDF – kører helt i renderer med pdf-lib.
 */
import { PDFDocument } from 'pdf-lib';

export interface PaperSize {
  id: string;
  label: string;
  /** Stående mål i PDF-punkter. */
  width: number;
  height: number;
}

const MM = 72 / 25.4;
export const PAPER_SIZES: readonly PaperSize[] = [
  { id: 'A4', label: 'A4 (210 × 297 mm)', width: 210 * MM, height: 297 * MM },
  { id: 'A3', label: 'A3 (297 × 420 mm)', width: 297 * MM, height: 420 * MM },
  { id: 'A2', label: 'A2 (420 × 594 mm)', width: 420 * MM, height: 594 * MM },
  { id: 'A1', label: 'A1 (594 × 841 mm)', width: 594 * MM, height: 841 * MM },
  { id: 'A0', label: 'A0 (841 × 1189 mm)', width: 841 * MM, height: 1189 * MM },
  { id: 'A5', label: 'A5 (148 × 210 mm)', width: 148 * MM, height: 210 * MM },
  { id: 'Letter', label: 'Letter (8,5 × 11 in)', width: 612, height: 792 },
];

export type Orientation = 'portrait' | 'landscape';

function oriented(size: PaperSize, orientation: Orientation): [number, number] {
  return orientation === 'portrait' ? [size.width, size.height] : [size.height, size.width];
}

export async function createBlankPdf(size: PaperSize, orientation: Orientation, pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Nyt dokument');
  doc.setCreator('IPDF Studio');
  const count = Math.max(1, Math.min(500, Math.round(pages)));
  for (let i = 0; i < count; i += 1) doc.addPage(oriented(size, orientation));
  return doc.save();
}

export type ImagePageMode = 'fit-a4' | 'image-size';

interface DecodedImage {
  bytes: Uint8Array;
  kind: 'png' | 'jpg';
  width: number;
  height: number;
}

/** PNG/JPEG bruges direkte; andre formater (WebP, GIF, BMP, HEIC hvis browseren kan) tegnes om til PNG. */
async function decode(file: File): Promise<DecodedImage> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: file.type || 'image/*' })).catch(() => {
    throw new Error(`"${file.name}" kunne ikke læses som billede.`);
  });
  const { width, height } = bitmap;
  try {
    if (file.type === 'image/png' || /\.png$/i.test(file.name)) return { bytes, kind: 'png', width, height };
    if (file.type === 'image/jpeg' || /\.jpe?g$/i.test(file.name)) return { bytes, kind: 'jpg', width, height };
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Billedet kunne ikke konverteres.');
    ctx.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Billedet kunne ikke konverteres.'))), 'image/png'),
    );
    canvas.width = canvas.height = 0;
    return { bytes: new Uint8Array(await blob.arrayBuffer()), kind: 'png', width, height };
  } finally {
    bitmap.close();
  }
}

/** Én side pr. billede, i den valgte rækkefølge. */
export async function imagesToPdf(files: readonly File[], mode: ImagePageMode): Promise<Uint8Array> {
  if (files.length === 0) throw new Error('Vælg mindst ét billede.');
  const doc = await PDFDocument.create();
  doc.setCreator('IPDF Studio');
  const a4 = PAPER_SIZES[0]!;
  for (const file of files) {
    const image = await decode(file);
    const embedded = image.kind === 'png' ? await doc.embedPng(image.bytes) : await doc.embedJpg(image.bytes);
    if (mode === 'image-size') {
      // 96 dpi → PDF-punkter, så skærmbilleder får naturlig størrelse.
      const w = (image.width * 72) / 96;
      const h = (image.height * 72) / 96;
      doc.addPage([w, h]).drawImage(embedded, { x: 0, y: 0, width: w, height: h });
    } else {
      const [pw, ph] = oriented(a4, image.width > image.height ? 'landscape' : 'portrait');
      const margin = 24;
      const scale = Math.min((pw - 2 * margin) / image.width, (ph - 2 * margin) / image.height);
      const w = image.width * scale;
      const h = image.height * scale;
      doc.addPage([pw, ph]).drawImage(embedded, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    }
  }
  return doc.save();
}
