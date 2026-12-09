/**
 * Enkelt indgangspunkt til platform-API'et for hele frontend'en.
 *
 *   import { getPdfApi, isElectron } from '@renderer/platform/pdf-api';
 *   const api = getPdfApi();            // altid ElectronPdfApi – aldrig undefined
 *   const result = await api.openFileDialog();
 *
 * I Electron returneres window.electronAPI (native dialoger, QPDF, OCR).
 * I en almindelig browser (Codespaces preview) returneres en fallback, der
 * bruger <input type="file">, downloads og pdf-lib. Operationer, der kræver
 * native værktøjer (kryptering, OCR), returnerer ENGINE_UNAVAILABLE.
 */
import { compressPdfBuffer, mergePdfBuffers, PdfOpsError, type NamedPdfBuffer } from '../../shared/pdf-ops';
import {
  looksLikePdf,
  MAX_PDF_FILE_SIZE_BYTES,
  type ElectronPdfApi,
  type EngineCapabilities,
  type ErrorCode,
  type OpenedPdfFile,
  type OpenFileResult,
  type OpenFilesResult,
  type PdfOperation,
  type PdfOperationResult,
  type PdfSource,
  type ProcessingEngine,
  type ProgressListener,
  type RejectedFile,
  type SaveFileResult,
  type TaskProgressEvent,
  type TaskStage,
} from '../../shared/types';

export function isElectron(): boolean {
  return typeof window !== 'undefined' && window.electronAPI !== undefined;
}

/* ------------------------------------------------------------------ */
/* Browser-fallback                                                    */
/* ------------------------------------------------------------------ */

const progressListeners = new Set<ProgressListener>();

function emitProgress(event: TaskProgressEvent): void {
  for (const listener of progressListeners) listener(event);
}

class BrowserOpError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BrowserOpError';
  }
}

function pickFiles(multiple: boolean): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.multiple = multiple;
    input.style.display = 'none';

    let settled = false;
    const finish = (files: File[] | null): void => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };

    input.addEventListener('change', () => {
      const files = input.files !== null ? Array.from(input.files) : [];
      finish(files.length > 0 ? files : null);
    });
    input.addEventListener('cancel', () => finish(null));

    document.body.appendChild(input);
    input.click();
  });
}

async function readBrowserFile(file: File): Promise<OpenedPdfFile> {
  if (file.size > MAX_PDF_FILE_SIZE_BYTES) {
    throw new BrowserOpError('FILE_TOO_LARGE', `"${file.name}" er større end 1 GB.`);
  }
  const data = new Uint8Array(await file.arrayBuffer());
  if (!looksLikePdf(data)) throw new BrowserOpError('NOT_A_PDF', `"${file.name}" er ikke en PDF-fil.`);
  return { filePath: null, fileName: file.name, sizeBytes: data.byteLength, data };
}

function toError(error: unknown): { status: 'error'; errorCode: ErrorCode; message: string } {
  if (error instanceof BrowserOpError || error instanceof PdfOpsError) {
    return { status: 'error', errorCode: error.code, message: error.message };
  }
  return {
    status: 'error',
    errorCode: 'UNKNOWN',
    message: error instanceof Error ? error.message : 'Ukendt fejl.',
  };
}

function ensurePdfName(name: string): string {
  const trimmed = name.trim().length > 0 ? name.trim() : 'dokument.pdf';
  return trimmed.toLowerCase().endsWith('.pdf') ? trimmed : `${trimmed}.pdf`;
}

function downloadPdf(fileName: string, data: Uint8Array): void {
  // Kopi sikrer en ArrayBuffer-baseret Uint8Array (krævet af BlobPart-typen).
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const url = URL.createObjectURL(new Blob([copy], { type: 'application/pdf' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function sourceToBuffer(source: PdfSource): NamedPdfBuffer {
  if (source.kind === 'path') {
    throw new BrowserOpError('NOT_SUPPORTED_IN_BROWSER', 'Filstier understøttes ikke i browseren. Send filens data.');
  }
  if (!looksLikePdf(source.data)) {
    throw new BrowserOpError('NOT_A_PDF', `"${source.fileName}" er ikke en PDF-fil.`);
  }
  return { fileName: source.fileName, data: source.data };
}

async function runBrowserOperation(
  operation: PdfOperation,
  requestedTaskId: string | undefined,
  work: (report: (stage: TaskStage, percent: number, message: string) => void) => Promise<{
    engine: ProcessingEngine;
    data: Uint8Array;
    inputBytes: number;
    message: string;
  }>,
): Promise<PdfOperationResult> {
  const taskId = requestedTaskId ?? crypto.randomUUID();
  const report = (stage: TaskStage, percent: number, message: string): void =>
    emitProgress({ taskId, operation, stage, percent: Math.round(percent), message });

  report('queued', 0, 'Starter…');
  try {
    const output = await work(report);
    report('done', 100, output.message);
    return {
      status: 'success',
      taskId,
      engine: output.engine,
      data: output.data,
      inputBytes: output.inputBytes,
      outputBytes: output.data.byteLength,
      message: output.message,
    };
  } catch (error: unknown) {
    const failure = toError(error);
    report('failed', 100, failure.message);
    return { ...failure, taskId };
  }
}

function unavailable(requestedTaskId: string | undefined, message: string): Promise<PdfOperationResult> {
  return Promise.resolve({
    status: 'error',
    errorCode: 'ENGINE_UNAVAILABLE',
    message,
    taskId: requestedTaskId ?? crypto.randomUUID(),
  });
}

const browserPdfApi: ElectronPdfApi = {
  async openFileDialog(): Promise<OpenFileResult> {
    try {
      const files = await pickFiles(false);
      const file = files?.[0];
      if (file === undefined) return { status: 'canceled' };
      return { status: 'opened', file: await readBrowserFile(file) };
    } catch (error: unknown) {
      return toError(error);
    }
  },

  async openMultipleFilesDialog(): Promise<OpenFilesResult> {
    const files = await pickFiles(true);
    if (files === null) return { status: 'canceled' };
    const opened: OpenedPdfFile[] = [];
    const rejected: RejectedFile[] = [];
    for (const file of files) {
      try {
        opened.push(await readBrowserFile(file));
      } catch (error: unknown) {
        const failure = toError(error);
        rejected.push({ fileName: file.name, errorCode: failure.errorCode, message: failure.message });
      }
    }
    if (opened.length === 0) {
      return { status: 'error', errorCode: 'NOT_A_PDF', message: 'Ingen af de valgte filer kunne åbnes som PDF.' };
    }
    return { status: 'opened', files: opened, rejected };
  },

  async saveFileDialog(request): Promise<SaveFileResult> {
    const fileName = ensurePdfName(request.defaultFileName);
    downloadPdf(fileName, request.data);
    return { status: 'saved', filePath: null, fileName, bytesWritten: request.data.byteLength };
  },

  async saveFile(): Promise<SaveFileResult> {
    return {
      status: 'error',
      errorCode: 'NOT_SUPPORTED_IN_BROWSER',
      message: 'Direkte gem er kun muligt i desktop-appen. Brug "Gem som…" for at downloade.',
    };
  },

  mergePdfs(request): Promise<PdfOperationResult> {
    return runBrowserOperation('merge', request.taskId, async (report) => {
      if (request.sources.length < 2) {
        throw new BrowserOpError('INVALID_INPUT', 'Vælg mindst to PDF-filer at flette.');
      }
      const inputs = request.sources.map(sourceToBuffer);
      const inputBytes = inputs.reduce((sum, input) => sum + input.data.byteLength, 0);
      const data = await mergePdfBuffers(inputs, (done, total) => {
        report('processing', (done / total) * 95, `Fletter fil ${done} af ${total}…`);
      });
      return { engine: 'pdf-lib', data, inputBytes, message: `${inputs.length} filer flettet.` };
    });
  },

  compressPdf(request): Promise<PdfOperationResult> {
    return runBrowserOperation('compress', request.taskId, async (report) => {
      const input = sourceToBuffer(request.source);
      report('processing', 30, 'Komprimerer i browseren…');
      const data = await compressPdfBuffer(input);
      const message =
        data.byteLength < input.data.byteLength
          ? 'Filen er komprimeret (browser-tilstand – desktop-appen med QPDF giver bedre resultat).'
          : 'Ingen besparelse mulig i browser-tilstand.';
      return { engine: 'pdf-lib', data, inputBytes: input.data.byteLength, message };
    });
  },

  encryptPdf(request): Promise<PdfOperationResult> {
    return unavailable(request.taskId, 'Kryptering er kun tilgængelig i desktop-appen (kræver QPDF).');
  },

  runOcr(request): Promise<PdfOperationResult> {
    return unavailable(request.taskId, 'OCR er kun tilgængelig i desktop-appen (kræver OCRmyPDF).');
  },

  async convertToPdfDialog(): Promise<OpenFilesResult> {
    return {
      status: 'error',
      errorCode: 'NOT_SUPPORTED_IN_BROWSER',
      message: 'Konvertering af Office-filer kræver desktop-appen og LibreOffice.',
    };
  },

  async getCapabilities(): Promise<EngineCapabilities> {
    return {
      runtime: 'browser',
      platform: 'browser',
      qpdf: false,
      ocr: false,
      office: false,
      canConvertOffice: false,
      canMerge: true,
      canCompress: true,
      canEncrypt: false,
      canRunOcr: false,
      maxFileSizeBytes: MAX_PDF_FILE_SIZE_BYTES,
    };
  },

  onProgress(listener) {
    progressListeners.add(listener);
    return () => {
      progressListeners.delete(listener);
    };
  },
};

/** Returnerer altid et brugbart API – Electron-broen hvis den findes, ellers browser-fallback. */
export function getPdfApi(): ElectronPdfApi {
  if (typeof window !== 'undefined' && window.electronAPI !== undefined) return window.electronAPI;
  return browserPdfApi;
}
