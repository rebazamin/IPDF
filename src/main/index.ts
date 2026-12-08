/**
 * Electron Main Process
 *  - Sikkert BrowserWindow (contextIsolation, sandbox, ingen nodeIntegration)
 *  - Native fil-dialoger (åbn én/flere PDF'er, gem PDF)
 *  - IPC-handlers for hele ElectronPdfApi med runtime-validering
 *  - Fallback til pdf-lib, når QPDF/OCRmyPDF ikke er installeret
 */
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  session,
  shell,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
  type WebContents,
} from 'electron';
import { compressPdfBuffer, mergePdfBuffers, PdfOpsError, type NamedPdfBuffer } from '../shared/pdf-ops';
import {
  IPC_CHANNELS,
  looksLikePdf,
  MAX_PDF_FILE_SIZE_BYTES,
  type EngineCapabilities,
  type ErrorCode,
  type ErrorResult,
  type OpenedPdfFile,
  type OpenFileResult,
  type OpenFilesResult,
  type PdfOperation,
  type PdfOperationResult,
  type PdfSource,
  type ProcessingEngine,
  type RejectedFile,
  type SaveFileResult,
  type TaskProgressEvent,
  type TaskStage,
} from '../shared/types';
import {
  compressWithQpdf,
  encryptWithQpdf,
  getToolStatus,
  ocrWithOcrmypdf,
  ToolError,
  withTempDir,
} from './external-tools';
import {
  parseCompressRequest,
  parseEncryptRequest,
  parseMergeRequest,
  parseOcrRequest,
  parseSaveFileDialogRequest,
  parseSaveFileRequest,
  ValidationError,
} from './ipc-validation';

/* ------------------------------------------------------------------ */
/* Konfiguration                                                       */
/* ------------------------------------------------------------------ */

const DEV_SERVER_URL = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined;
const PRELOAD_PATH = join(__dirname, '../preload/index.js');
const RENDERER_INDEX_PATH = join(__dirname, '../renderer/index.html');
const RENDERER_INDEX_URL = pathToFileURL(RENDERER_INDEX_PATH).href;

const PDF_FILTERS = [{ name: 'PDF-dokumenter', extensions: ['pdf'] }];

let mainWindow: BrowserWindow | null = null;

/* ------------------------------------------------------------------ */
/* Sti-allowlist                                                       */
/* Renderer må kun læse/skrive stier, brugeren selv har valgt i en      */
/* native dialog. En kompromitteret renderer kan dermed ikke tilgå      */
/* vilkårlige filer på disken.                                         */
/* ------------------------------------------------------------------ */

const approvedPaths = new Set<string>();

function normalizePath(filePath: string): string {
  const absolute = resolve(filePath);
  return process.platform === 'win32' || process.platform === 'darwin' ? absolute.toLowerCase() : absolute;
}

function approvePath(filePath: string): void {
  approvedPaths.add(normalizePath(filePath));
}

function isApprovedPath(filePath: string): boolean {
  return approvedPaths.has(normalizePath(filePath));
}

/* ------------------------------------------------------------------ */
/* Fejlhåndtering                                                      */
/* ------------------------------------------------------------------ */

function errorResult(errorCode: ErrorCode, message: string): ErrorResult {
  return { status: 'error', errorCode, message };
}

function toErrorResult(error: unknown): ErrorResult {
  if (error instanceof ValidationError) return errorResult(error.code, error.message);
  if (error instanceof PdfOpsError) return errorResult(error.code, error.message);
  if (error instanceof ToolError) return errorResult('ENGINE_FAILED', error.message);
  if (error instanceof FileAccessError) return errorResult(error.code, error.message);
  const message = error instanceof Error ? error.message : 'Ukendt fejl.';
  console.error('[main] Uventet fejl:', error);
  return errorResult('UNKNOWN', message);
}

class FileAccessError extends Error {
  constructor(
    readonly code: Extract<ErrorCode, 'READ_FAILED' | 'WRITE_FAILED' | 'PATH_NOT_ALLOWED' | 'NOT_A_PDF' | 'FILE_TOO_LARGE'>,
    message: string,
  ) {
    super(message);
    this.name = 'FileAccessError';
  }
}

/* ------------------------------------------------------------------ */
/* Fil-I/O                                                             */
/* ------------------------------------------------------------------ */

async function readPdfFromDisk(filePath: string): Promise<OpenedPdfFile> {
  const fileName = basename(filePath);
  let size: number;
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new FileAccessError('READ_FAILED', `"${fileName}" er ikke en fil.`);
    size = info.size;
  } catch (error: unknown) {
    if (error instanceof FileAccessError) throw error;
    throw new FileAccessError('READ_FAILED', `"${fileName}" kunne ikke findes eller læses.`);
  }
  if (size > MAX_PDF_FILE_SIZE_BYTES) {
    throw new FileAccessError('FILE_TOO_LARGE', `"${fileName}" er større end 1 GB.`);
  }

  let buffer: Buffer;
  try {
    buffer = await readFile(filePath);
  } catch {
    throw new FileAccessError('READ_FAILED', `"${fileName}" kunne ikke læses.`);
  }
  const data = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (!looksLikePdf(data)) throw new FileAccessError('NOT_A_PDF', `"${fileName}" er ikke en PDF-fil.`);

  return { filePath, fileName, sizeBytes: data.byteLength, data };
}

/** Atomisk skrivning: skriv til midlertidig fil i samme mappe og omdøb. */
async function writeFileAtomic(filePath: string, data: Uint8Array): Promise<void> {
  const tempPath = join(dirname(filePath), `.${basename(filePath)}.${randomUUID()}.tmp`);
  try {
    await writeFile(tempPath, data);
    await rename(tempPath, filePath);
  } catch (error: unknown) {
    await rm(tempPath, { force: true });
    const reason = error instanceof Error ? error.message : 'ukendt årsag';
    throw new FileAccessError(
      'WRITE_FAILED',
      `Filen kunne ikke gemmes (${reason}). Er den åben i et andet program?`,
    );
  }
}

function ensurePdfExtension(filePath: string): string {
  return extname(filePath).toLowerCase() === '.pdf' ? filePath : `${filePath}.pdf`;
}

function sanitizeFileName(name: string): string {
  const cleaned = basename(name)
    .replace(/[<>:"/\\|?*]/g, '')
    .split('')
    .filter((char) => char.charCodeAt(0) >= 0x20)
    .join('')
    .trim();
  return ensurePdfExtension(cleaned.length > 0 ? cleaned : 'dokument.pdf');
}

async function resolveSource(source: PdfSource): Promise<NamedPdfBuffer> {
  if (source.kind === 'path') {
    if (!isApprovedPath(source.filePath)) {
      throw new FileAccessError('PATH_NOT_ALLOWED', 'Filen skal vælges via en fil-dialog først.');
    }
    const file = await readPdfFromDisk(source.filePath);
    return { fileName: file.fileName, data: file.data };
  }
  if (!looksLikePdf(source.data)) {
    throw new FileAccessError('NOT_A_PDF', `"${source.fileName}" er ikke en PDF-fil.`);
  }
  return { fileName: source.fileName, data: source.data };
}

/* ------------------------------------------------------------------ */
/* IPC-sikkerhed                                                       */
/* ------------------------------------------------------------------ */

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  if (frame === null || frame.parent !== null) return false;
  const url = frame.url;
  if (DEV_SERVER_URL !== undefined && url.startsWith(DEV_SERVER_URL)) return true;
  return url.startsWith(RENDERER_INDEX_URL);
}

function handle<TResult>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, payload: unknown) => Promise<TResult>,
): void {
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, payload: unknown) => {
    if (!isTrustedSender(event)) {
      throw new Error(`Afvist IPC-kald på "${channel}" fra ikke-betroet afsender.`);
    }
    return handler(event, payload);
  });
}

function parentWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender);
}

/* ------------------------------------------------------------------ */
/* Lange opgaver + progress                                            */
/* ------------------------------------------------------------------ */

type ProgressReporter = (stage: TaskStage, percent: number, message: string) => void;

interface OperationOutput {
  engine: ProcessingEngine;
  data: Uint8Array;
  inputBytes: number;
  message: string;
}

function createProgressReporter(sender: WebContents, taskId: string, operation: PdfOperation): ProgressReporter {
  return (stage, percent, message) => {
    if (sender.isDestroyed()) return;
    const event: TaskProgressEvent = {
      taskId,
      operation,
      stage,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      message,
    };
    sender.send(IPC_CHANNELS.progress, event);
  };
}

async function runOperation(
  event: IpcMainInvokeEvent,
  operation: PdfOperation,
  requestedTaskId: string | undefined,
  work: (report: ProgressReporter) => Promise<OperationOutput>,
): Promise<PdfOperationResult> {
  const taskId = requestedTaskId ?? randomUUID();
  const report = createProgressReporter(event.sender, taskId, operation);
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
    const result = toErrorResult(error);
    report('failed', 100, result.message);
    return { ...result, taskId };
  }
}

/** Starter en "hjerteslag"-progress for eksterne værktøjer uden egen procentangivelse. */
function startHeartbeat(report: ProgressReporter, label: string, from: number, to: number): () => void {
  const startedAt = Date.now();
  let percent = from;
  const timer = setInterval(() => {
    percent = Math.min(to, percent + (to - percent) * 0.08);
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    report('processing', percent, `${label} (${seconds} s)`);
  }, 1500);
  return () => clearInterval(timer);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/* ------------------------------------------------------------------ */
/* IPC-handlers                                                        */
/* ------------------------------------------------------------------ */

function registerIpcHandlers(): void {
  handle<OpenFileResult>(IPC_CHANNELS.openFileDialog, async (event) => {
    try {
      const options: OpenDialogOptions = {
        title: 'Åbn PDF',
        properties: ['openFile'],
        filters: PDF_FILTERS,
      };
      const win = parentWindow(event);
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      const filePath = result.filePaths[0];
      if (result.canceled || filePath === undefined) return { status: 'canceled' };

      const file = await readPdfFromDisk(filePath);
      approvePath(filePath);
      app.addRecentDocument(filePath);
      return { status: 'opened', file };
    } catch (error: unknown) {
      return toErrorResult(error);
    }
  });

  handle<OpenFilesResult>(IPC_CHANNELS.openMultipleFilesDialog, async (event) => {
    try {
      const options: OpenDialogOptions = {
        title: 'Vælg PDF-filer',
        properties: ['openFile', 'multiSelections'],
        filters: PDF_FILTERS,
      };
      const win = parentWindow(event);
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) return { status: 'canceled' };

      const files: OpenedPdfFile[] = [];
      const rejected: RejectedFile[] = [];
      for (const filePath of result.filePaths) {
        try {
          files.push(await readPdfFromDisk(filePath));
          approvePath(filePath);
        } catch (error: unknown) {
          const failure = toErrorResult(error);
          rejected.push({ fileName: basename(filePath), errorCode: failure.errorCode, message: failure.message });
        }
      }
      if (files.length === 0) {
        return errorResult('NOT_A_PDF', 'Ingen af de valgte filer kunne åbnes som PDF.');
      }
      return { status: 'opened', files, rejected };
    } catch (error: unknown) {
      return toErrorResult(error);
    }
  });

  handle<SaveFileResult>(IPC_CHANNELS.saveFileDialog, async (event, payload) => {
    try {
      const request = parseSaveFileDialogRequest(payload);
      if (!looksLikePdf(request.data)) return errorResult('NOT_A_PDF', 'Data er ikke en gyldig PDF.');

      const options = {
        title: 'Gem PDF',
        defaultPath: join(app.getPath('documents'), sanitizeFileName(request.defaultFileName)),
        filters: PDF_FILTERS,
      };
      const win = parentWindow(event);
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (result.canceled || result.filePath === undefined || result.filePath.length === 0) {
        return { status: 'canceled' };
      }

      const filePath = ensurePdfExtension(result.filePath);
      await writeFileAtomic(filePath, request.data);
      approvePath(filePath);
      app.addRecentDocument(filePath);
      return { status: 'saved', filePath, fileName: basename(filePath), bytesWritten: request.data.byteLength };
    } catch (error: unknown) {
      return toErrorResult(error);
    }
  });

  handle<SaveFileResult>(IPC_CHANNELS.saveFile, async (_event, payload) => {
    try {
      const request = parseSaveFileRequest(payload);
      if (!isApprovedPath(request.filePath)) {
        return errorResult('PATH_NOT_ALLOWED', 'Brug "Gem som…" for at vælge en placering.');
      }
      if (!looksLikePdf(request.data)) return errorResult('NOT_A_PDF', 'Data er ikke en gyldig PDF.');

      await writeFileAtomic(request.filePath, request.data);
      return {
        status: 'saved',
        filePath: request.filePath,
        fileName: basename(request.filePath),
        bytesWritten: request.data.byteLength,
      };
    } catch (error: unknown) {
      return toErrorResult(error);
    }
  });

  handle<PdfOperationResult>(IPC_CHANNELS.mergePdfs, async (event, payload) => {
    let request;
    try {
      request = parseMergeRequest(payload);
    } catch (error: unknown) {
      return { ...toErrorResult(error), taskId: randomUUID() };
    }
    const { sources } = request;
    return runOperation(event, 'merge', request.taskId, async (report) => {
      const inputs: NamedPdfBuffer[] = [];
      for (let i = 0; i < sources.length; i += 1) {
        const source = sources[i];
        if (source === undefined) continue;
        report('reading', (i / sources.length) * 30, `Læser fil ${i + 1} af ${sources.length}…`);
        inputs.push(await resolveSource(source));
      }
      const inputBytes = inputs.reduce((sum, input) => sum + input.data.byteLength, 0);
      const data = await mergePdfBuffers(inputs, (done, total) => {
        report('processing', 30 + (done / total) * 65, `Fletter fil ${done} af ${total}…`);
      });
      return {
        engine: 'pdf-lib',
        data,
        inputBytes,
        message: `${inputs.length} filer flettet (${formatBytes(data.byteLength)}).`,
      };
    });
  });

  handle<PdfOperationResult>(IPC_CHANNELS.compressPdf, async (event, payload) => {
    let request;
    try {
      request = parseCompressRequest(payload);
    } catch (error: unknown) {
      return { ...toErrorResult(error), taskId: randomUUID() };
    }
    const { source, level } = request;
    return runOperation(event, 'compress', request.taskId, async (report) => {
      report('reading', 5, 'Læser PDF…');
      const input = await resolveSource(source);
      const tools = await getToolStatus();

      let engine: ProcessingEngine;
      let data: Uint8Array;
      if (tools.qpdfPath !== null) {
        const qpdfPath = tools.qpdfPath;
        engine = 'qpdf';
        data = await withTempDir(async (dir) => {
          const inputPath = join(dir, 'input.pdf');
          const outputPath = join(dir, 'output.pdf');
          await writeFile(inputPath, input.data);
          const stop = startHeartbeat(report, 'Komprimerer med QPDF…', 15, 90);
          try {
            await compressWithQpdf(qpdfPath, inputPath, outputPath, level);
          } finally {
            stop();
          }
          const output = await readFile(outputPath);
          return new Uint8Array(output.buffer, output.byteOffset, output.byteLength);
        });
        if (data.byteLength >= input.data.byteLength) data = input.data;
      } else {
        engine = 'pdf-lib';
        report('processing', 30, 'QPDF ikke fundet – bruger indbygget komprimering…');
        data = await compressPdfBuffer(input);
      }

      const saved = input.data.byteLength - data.byteLength;
      const percent = input.data.byteLength > 0 ? Math.round((saved / input.data.byteLength) * 100) : 0;
      const message =
        saved > 0
          ? `Komprimeret fra ${formatBytes(input.data.byteLength)} til ${formatBytes(data.byteLength)} (−${percent} %).`
          : 'Filen er allerede optimeret – ingen yderligere besparelse.';
      return { engine, data, inputBytes: input.data.byteLength, message };
    });
  });

  handle<PdfOperationResult>(IPC_CHANNELS.encryptPdf, async (event, payload) => {
    let request;
    try {
      request = parseEncryptRequest(payload);
    } catch (error: unknown) {
      return { ...toErrorResult(error), taskId: randomUUID() };
    }
    const tools = await getToolStatus();
    if (tools.qpdfPath === null || !tools.qpdfSupportsEncryption) {
      const message =
        tools.qpdfPath === null
          ? 'Kryptering kræver QPDF. Installér QPDF 11.7 eller nyere og genstart programmet.'
          : 'Den installerede QPDF er for gammel. Kryptering kræver QPDF 11.7 eller nyere.';
      return { ...errorResult('ENGINE_UNAVAILABLE', message), taskId: request.taskId ?? randomUUID() };
    }
    const qpdfPath = tools.qpdfPath;
    const { source, userPassword, ownerPassword, permissions } = request;

    return runOperation(event, 'encrypt', request.taskId, async (report) => {
      report('reading', 10, 'Læser PDF…');
      const input = await resolveSource(source);
      const data = await withTempDir(async (dir) => {
        const inputPath = join(dir, 'input.pdf');
        const outputPath = join(dir, 'output.pdf');
        await writeFile(inputPath, input.data);
        report('processing', 40, 'Krypterer med AES-256…');
        await encryptWithQpdf(qpdfPath, dir, inputPath, outputPath, userPassword, ownerPassword, permissions);
        report('writing', 90, 'Klargør krypteret fil…');
        const output = await readFile(outputPath);
        return new Uint8Array(output.buffer, output.byteOffset, output.byteLength);
      });
      return {
        engine: 'qpdf',
        data,
        inputBytes: input.data.byteLength,
        message: 'PDF krypteret med AES-256.',
      };
    });
  });

  handle<PdfOperationResult>(IPC_CHANNELS.runOcr, async (event, payload) => {
    let request;
    try {
      request = parseOcrRequest(payload);
    } catch (error: unknown) {
      return { ...toErrorResult(error), taskId: randomUUID() };
    }
    const tools = await getToolStatus();
    if (tools.ocrmypdfPath === null) {
      return {
        ...errorResult(
          'ENGINE_UNAVAILABLE',
          'OCR kræver OCRmyPDF og Tesseract (med de valgte sprogpakker). Installér dem og genstart programmet.',
        ),
        taskId: request.taskId ?? randomUUID(),
      };
    }
    const ocrmypdfPath = tools.ocrmypdfPath;
    const { source, languages, deskew } = request;

    return runOperation(event, 'ocr', request.taskId, async (report) => {
      report('reading', 5, 'Læser PDF…');
      const input = await resolveSource(source);
      const data = await withTempDir(async (dir) => {
        const inputPath = join(dir, 'input.pdf');
        const outputPath = join(dir, 'output.pdf');
        await writeFile(inputPath, input.data);
        const stop = startHeartbeat(report, `Kører tekstgenkendelse (${languages.join(', ')})…`, 10, 95);
        try {
          await ocrWithOcrmypdf(ocrmypdfPath, inputPath, outputPath, languages, deskew);
        } finally {
          stop();
        }
        const output = await readFile(outputPath);
        return new Uint8Array(output.buffer, output.byteOffset, output.byteLength);
      });
      return {
        engine: 'ocrmypdf',
        data,
        inputBytes: input.data.byteLength,
        message: 'Tekstgenkendelse fuldført – dokumentet er nu søgbart.',
      };
    });
  });

  handle<EngineCapabilities>(IPC_CHANNELS.getCapabilities, async () => {
    const tools = await getToolStatus();
    const platform = process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux';
    return {
      runtime: 'electron',
      platform,
      qpdf: tools.qpdfPath !== null,
      ocr: tools.ocrmypdfPath !== null,
      canMerge: true,
      canCompress: true,
      canEncrypt: tools.qpdfPath !== null && tools.qpdfSupportsEncryption,
      canRunOcr: tools.ocrmypdfPath !== null,
      maxFileSizeBytes: MAX_PDF_FILE_SIZE_BYTES,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Vindue                                                              */
/* ------------------------------------------------------------------ */

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'PDF Editor',
    backgroundColor: '#0f172a',
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win.show());

  // Eksterne links åbnes i systemets browser – aldrig i app-vinduet.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    const allowed =
      (DEV_SERVER_URL !== undefined && url.startsWith(DEV_SERVER_URL)) || url.startsWith(RENDERER_INDEX_URL);
    if (!allowed) event.preventDefault();
  });

  if (DEV_SERVER_URL !== undefined) {
    void win.loadURL(DEV_SERVER_URL);
  } else {
    void win.loadFile(RENDERER_INDEX_PATH);
  }

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  return win;
}

function hardenSession(): void {
  // Kun udklipsholder-skrivning er tilladt (kopiér tekst fra PDF).
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write');
  });
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return permission === 'clipboard-sanitized-write';
  });
}

/* ------------------------------------------------------------------ */
/* App-livscyklus                                                      */
/* ------------------------------------------------------------------ */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow === null) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });

  void app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('com.pdfeditor.app');
    hardenSession();
    registerIpcHandlers();
    void getToolStatus(); // Varm cachen op i baggrunden.
    mainWindow = createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
