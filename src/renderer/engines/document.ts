import { PDFDocument } from 'pdf-lib';
import type { PDFDocumentProxy, TextLayer } from 'pdfjs-dist';
import type { PdfPageInfo } from '../../shared/types';
import { fromPdfLib, rotationOf, type PageGeometry } from './coordinates';

// Electron 38's Chromium lacks some built-ins used in recent PDF.js 5.x.
const modern = 'getOrInsertComputed' in Map.prototype && 'fromBase64' in Uint8Array;
const engine = modern ? import('pdfjs-dist') : import('pdfjs-dist/legacy/build/pdf.mjs');
const workerUrl = modern
  ? new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url)
  : new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url);

export interface LoadedDocument {
  pdf: PDFDocumentProxy;
  TextLayer: typeof TextLayer;
  geometry: PageGeometry[];
  pages: PdfPageInfo[];
  thumbnails: Map<string, string>;
}

async function load(data: Uint8Array): Promise<LoadedDocument> {
  const assets = new URL('./pdfjs-assets/', document.baseURI).href;
  const { getDocument, GlobalWorkerOptions, TextLayer } = await engine;
  GlobalWorkerOptions.workerSrc = workerUrl.href;
  const task = getDocument({
    data: data.slice(), // PDF.js transfers ownership to its worker.
    cMapUrl: assets + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: assets + 'standard_fonts/',
    wasmUrl: assets + 'wasm/',
    useWasm: false,
    stopAtErrors: true,
    // Bevar fontdata, så "Rediger PDF" kan genbruge dokumentets egne fonte.
    fontExtraProperties: true,
  });
  try {
    const [pdf, metadata] = await Promise.all([
      task.promise,
      PDFDocument.load(data, { updateMetadata: false }),
    ]);
    const pages: PdfPageInfo[] = [];
    const geometry: PageGeometry[] = [];
    for (const [i, source] of metadata.getPages().entries()) {
      const page = await pdf.getPage(i + 1);
      const media = source.getMediaBox();
      const unit = page.userUnit;
      const [left = 0, bottom = 0, right = 0, top = 0] = page.view;
      const view = {
        ...fromPdfLib({ x: left, y: top }, { media, unit }),
        width: (right - left) * unit,
        height: (top - bottom) * unit,
      };
      geometry.push({ media, unit, view });
      pages.push({ pageNumber: i + 1, rotation: rotationOf(page.rotate), isDeleted: false, cropBox: null });
    }
    return { pdf, TextLayer, pages, geometry, thumbnails: new Map() };
  } catch (error) {
    await task.destroy();
    throw error;
  }
}

// Tabs and in-flight exports lease the same proxy. Closing a tab during an
// export releases its own lease without invalidating the export's worker.
const documents = new WeakMap<Uint8Array, { ready: Promise<LoadedDocument>; users: number }>();
export function acquireDocument(data: Uint8Array) {
  let entry = documents.get(data);
  if (!entry) {
    entry = { ready: load(data), users: 0 };
    documents.set(data, entry);
  }
  const resource = entry;
  resource.users++;
  let released = false;
  return {
    ready: resource.ready,
    release() {
      if (released) return;
      released = true;
      if (--resource.users === 0) {
        documents.delete(data);
        void resource.ready
          .then((doc) => {
            doc.thumbnails.clear();
            return doc.pdf.destroy();
          })
          .catch(() => {
            /* Failed loads already destroy their task. */
          });
      }
    },
  };
}
