import {
  decodePDFRawStream,
  degrees,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  rgb,
} from 'pdf-lib';
import { PAPER_SCALE, type PdfDocumentState } from '../../../shared/types';
import { exportDocument } from '../exportDocument';

/** Run in the browser preview. Inspect the image stream itself, independently
 * of page drawing commands, so a black rectangle painted over a secret fails. */
export async function checkRedaction(): Promise<void> {
  const source = await PDFDocument.create();
  const page = source.addPage();
  page.setMediaBox(-40, -20, 200, 120);
  page.setCropBox(-20, -10, 170, 100);
  page.setRotation(degrees(90));
  page.node.set(PDFName.of('UserUnit'), PDFNumber.of(2));
  page.drawText('hidden text', { x: 10, y: 42, size: 3 });
  const patch = document.createElement('canvas');
  patch.width = patch.height = 8;
  const ctx = patch.getContext('2d')!;
  ctx.fillStyle = 'red';
  ctx.fillRect(0, 0, 8, 8);
  page.drawImage(await source.embedPng(patch.toDataURL()), { x: 10, y: 40, width: 20, height: 10 });
  page.drawRectangle({ x: 45, y: 40, width: 10, height: 10, color: rgb(0, 1, 0) });
  source.addPage().drawText('deleted page');
  source.setTitle('private title');
  await source.attach(new Uint8Array([42]), 'private.txt');
  const state: PdfDocumentState = {
    id: 'test',
    fileName: 'input.pdf',
    filePath: null,
    activePage: 1,
    zoom: 1,
    isDirty: true,
    totalPages: 2,
    measurements: [],
    guides: [],
    scale: PAPER_SCALE,
    pages: [
      { pageNumber: 1, rotation: 270, isDeleted: false, cropBox: null },
      { pageNumber: 2, rotation: 0, isDeleted: true, cropBox: null },
    ],
    annotations: [
      {
        id: 'mask',
        type: 'redact',
        pageNumber: 1,
        x: 95,
        y: 95,
        width: 55,
        height: 35,
        color: '#FFFFFF00',
        strokeWidth: 0,
      },
    ],
  };
  const clean = await PDFDocument.load(await exportDocument(await source.save(), state), {
    updateMetadata: false,
  });
  const resultPage = clean.getPage(0);
  if (
    clean.getPageCount() !== 1 ||
    resultPage.getRotation().angle !== 270 ||
    resultPage.getWidth() !== 340 ||
    resultPage.getHeight() !== 200 ||
    clean.getTitle()
  )
    throw new Error('Sidestørrelse, rotation, sletning eller metadata.');
  const images: PDFRawStream[] = [];
  for (const [, object] of clean.context.enumerateIndirectObjects()) {
    const dict = object instanceof PDFRawStream ? object.dict : object;
    if (!(dict instanceof PDFDict)) continue;
    const type = dict.get(PDFName.of('Type'))?.toString();
    if (type && ['/Font', '/Filespec', '/EmbeddedFile', '/Annot'].includes(type))
      throw new Error('Kildeobjekt i eksporten: ' + type);
    if (dict.get(PDFName.of('Subtype'))?.toString() === '/Image' && object instanceof PDFRawStream)
      images.push(object);
  }
  const image = images[0];
  if (!image || images.length !== 1) throw new Error('Der skal være ét færdigt sidebillede.');
  const pixels = decodePDFRawStream(image).decode();
  const width = image.dict.lookup(PDFName.of('Width'), PDFNumber).asNumber();
  const scale = width / resultPage.getWidth();
  // Crop top left is (40,20) in physical MediaBox points.
  function pixel(x: number, y: number) {
    const i = 3 * (Math.floor((y - 20) * scale) * width + Math.floor((x - 40) * scale));
    return Array.from(pixels.slice(i, i + 3)).join(',');
  }
  if (pixel(120, 110) !== '0,0,0' || pixel(180, 110) !== '0,255,0')
    throw new Error('Masken og kontrolfarven ligger forkert i selve billedstrømmen.');
}
