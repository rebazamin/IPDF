/**
 * Genererer testfiler uden ekstra afhængigheder (kun pdf-lib + Node's zlib).
 * Den "scannede" side kræver pdftoppm (Poppler); mangler den, springes OCR-succestesten over.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, truncateSync, closeSync, openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** Minimal PNG-encoder (RGB, 8 bit). */
function png(width, height, pixel) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * (width * 3 + 1) + 1 + x * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function createFixtures(dir = join(tmpdir(), 'ipdf-backend-fixtures')) {
  mkdirSync(dir, { recursive: true });
  const textPdf = async (name, label, pages) => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= pages; i++) {
      const page = doc.addPage([595, 842]);
      page.drawText(`${label} side ${i}`, { x: 60, y: 760, size: 28, font });
      page.drawText('INVOICE NUMBER 4711', { x: 60, y: 640, size: 40, font });
    }
    writeFileSync(join(dir, name), await doc.save({ useObjectStreams: false }));
  };
  await textPdf('A.pdf', 'Alpha', 3);
  await textPdf('B.pdf', 'Bravo', 2);
  await textPdf('C.pdf', 'Charlie', 1);

  const image = png(1200, 1200, (x, y) => [(x * 255) / 1200, (y * 255) / 1200, (x ^ y) & 255]);
  const photo = await PDFDocument.create();
  const embedded = await photo.embedPng(image);
  for (let i = 0; i < 2; i++) photo.addPage([595, 842]).drawImage(embedded, { x: 20, y: 120, width: 555, height: 555 });
  writeFileSync(join(dir, 'photo.pdf'), await photo.save({ useObjectStreams: false }));

  writeFileSync(join(dir, 'notpdf.pdf'), 'Dette er ikke en PDF');
  const huge = join(dir, 'huge.pdf');
  closeSync(openSync(huge, 'w'));
  truncateSync(huge, 1100 * 1024 * 1024); // sparse – fylder ikke på disken

  // Office-dokument (RTF i Windows-1252, som Word gemmer det)
  writeFileSync(
    join(dir, 'tilbud.rtf'),
    "{\\rtf1\\ansi\\ansicpg1252\\deff0 {\\fonttbl {\\f0 Arial;}}\\f0\\fs28 Tilbud 4711 fra Lafuco\\par Montering af brandd\\'f8re\\par}",
  );

  // Scannet side: rasterisér C.pdf og indlejr kun billedet (intet tekstlag).
  const scanPath = join(dir, 'scan.pdf');
  const raster = spawnSync('pdftoppm', ['-r', '150', '-png', '-singlefile', join(dir, 'C.pdf'), join(dir, 'scan')]);
  if (raster.status === 0 && existsSync(join(dir, 'scan.png'))) {
    const scan = await PDFDocument.create();
    const img = await scan.embedPng(readFileSync(join(dir, 'scan.png')));
    scan.addPage([595, 842]).drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
    writeFileSync(scanPath, await scan.save());
  }
  return { dir, hasScan: existsSync(scanPath) };
}
