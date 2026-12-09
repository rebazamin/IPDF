/**
 * Electron Main Process
 *  - Sikkert BrowserWindow (contextIsolation, sandbox, ingen nodeIntegration)
 *  - Native fil-dialoger (åbn én/flere PDF'er, gem PDF)
 *  - IPC-handlers for hele ElectronPdfApi med runtime-validering
 *  - Fallback til pdf-lib, når QPDF/OCRmyPDF ikke er installeret
 */
import { randomUUID } from 'node:crypto';
import { chmod, open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  net,
  protocol,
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
  OFFICE_EXTENSIONS,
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
  convertWithLibreOffice,
  compressWithQpdf,
  encryptWithQpdf,
  getToolStatus,
  missingLanguageMessage,
  missingOcrLanguages,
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
import { runSmokeTest } from './smoke-test';

/* ------------------------------------------------------------------ */
/* Konfiguration                                                       */
/* ------------------------------------------------------------------ */

const DEV_SERVER_URL = !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined;
const PRELOAD_PATH = join(__dirname, '../preload/index.js');
const RENDERER_ROOT = join(__dirname, '../renderer');

/**
 * Den byggede renderer serveres fra app://renderer/ i stedet for file://.
 * Så virker fetch, module workers og CSP 'self' for pdf.js (cmaps, fonts, wasm)
 * præcis som i browseren, og renderer får ingen generel file://-adgang.
 */
const APP_SCHEME = 'app';
const APP_HOST = 'renderer';
const RENDERER_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const RENDERER_INDEX_URL = `${RENDERER_ORIGIN}/index.html`;

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true },
  },
]);

function registerAppProtocol(): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return new Response('Not found', { status: 404 });
    const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const target = resolve(RENDERER_ROOT, `.${pathname}`);
    const rel = relative(RENDERER_ROOT, target);
    if (rel.length === 0 || rel.startsWith('..') || isAbsolute(rel)) {
      return new Response('Forbidden', { status: 403 });
    }
    return net.fetch(pathToFileURL(target).href);
  });
}

function isRendererUrl(url: string): boolean {
  if (DEV_SERVER_URL !== undefined && url.startsWith(DEV_SERVER_URL)) return true;
  return url === RENDERER_ORIGIN || url.startsWith(`${RENDERER_ORIGIN}/`);
}

const PDF_FILTERS = [{ name: 'PDF-dokumenter', extensions: ['pdf'] }];

let mainWindow: BrowserWindow | null = null;

/* ------------------------------------------------------------------ */
/* Sti-allowlist                                                       */
/* Renderer må kun læse/skrive stier, brugeren selv har valgt i en      */
/* native dialog. En kompromitteret renderer kan dermed ikke tilgå      */
/* vilkårlige filer på disken.                                         */
/* ------------------------------------------------------------------ */

const approvedPaths = new Set<string>();

/** Sidst brugte mappe i en fil-dialog – bruges som startmappe i næste dialog. */
let lastDirectory: string | null = null;

function rememberDirectory(filePath: string): void {
  lastDirectory = dirname(filePath);
}

function dialogDirectory(): string {
  return lastDirectory ?? app.getPath('documents');
}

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
  if (error instanceof EngineUnavailableError) return errorResult('ENGINE_UNAVAILABLE', error.message);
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

/**
 * Atomisk skrivning af præcis de bytes, renderer har sendt:
 *  1. skriv til en midlertidig fil i samme mappe og fsync den,
 *  2. omdøb den over destinationen (atomisk på samme filsystem).
 * Fejler et trin, fjernes den midlertidige fil, og den eksisterende fil er urørt.
 * Et symlink følges, så linket bevares og målet opdateres.
 */
async function writeFileAtomic(filePath: string, data: Uint8Array): Promise<void> {
  let target = filePath;
  let existingMode: number | null = null;
  try {
    target = await realpath(filePath);
    existingMode = (await stat(target)).mode & 0o777;
  } catch {
    // Ny fil – intet at bevare.
  }

  const tempPath = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  try {
    const handle = await open(tempPath, 'wx', existingMode ?? 0o644);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (existingMode !== null) await chmod(tempPath, existingMode);
    await rename(tempPath, target);
  } catch (error: unknown) {
    await rm(tempPath, { force: true });
    const reason = error instanceof Error ? error.message : 'ukendt årsag';
    throw new FileAccessError(
      'WRITE_FAILED',
      `Filen kunne ikke gemmes (${reason}). Den eksisterende fil er ikke ændret. Er den åben i et andet program?`,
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
  return isRendererUrl(frame.url);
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

class EngineUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineUnavailableError';
  }
}

/** Læser taskId uden at kræve, at resten af forespørgslen er gyldig. */
function peekTaskId(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const value = (payload as Record<string, unknown>)['taskId'];
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : undefined;
}

/**
 * Fælles indgang for lange opgaver: validering, taskId, progress og slutstatus.
 * Også valideringsfejl og manglende værktøjer sender en 'failed'-hændelse med
 * samme taskId, så UI'et altid får en afslutning.
 */
function handleOperation<TRequest>(
  channel: string,
  operation: PdfOperation,
  parse: (payload: unknown) => TRequest,
  work: (request: TRequest, report: ProgressReporter) => Promise<OperationOutput>,
): void {
  handle<PdfOperationResult>(channel, async (event, payload) =>
    runOperation(event, operation, peekTaskId(payload), async (report) => work(parse(payload), report)),
  );
}

function registerIpcHandlers(): void {
  handle<OpenFileResult>(IPC_CHANNELS.openFileDialog, async (event) => {
    try {
      const options: OpenDialogOptions = {
        title: 'Åbn PDF',
        defaultPath: dialogDirectory(),
        properties: ['openFile'],
        filters: PDF_FILTERS,
      };
      const win = parentWindow(event);
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      const filePath = result.filePaths[0];
      if (result.canceled || filePath === undefined) return { status: 'canceled' };

      rememberDirectory(filePath);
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
        defaultPath: dialogDirectory(),
        properties: ['openFile', 'multiSelections'],
        filters: PDF_FILTERS,
      };
      const win = parentWindow(event);
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) return { status: 'canceled' };
      const firstPath = result.filePaths[0];
      if (firstPath !== undefined) rememberDirectory(firstPath);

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
        defaultPath: join(dialogDirectory(), sanitizeFileName(request.defaultFileName)),
        filters: PDF_FILTERS,
      };
      const win = parentWindow(event);
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (result.canceled || result.filePath === undefined || result.filePath.length === 0) {
        return { status: 'canceled' };
      }

      const filePath = ensurePdfExtension(result.filePath);
      await writeFileAtomic(filePath, request.data);
      rememberDirectory(filePath);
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

  handleOperation(IPC_CHANNELS.mergePdfs, 'merge', parseMergeRequest, async ({ sources }, report) => {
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
      message: `${inputs.length} filer flettet i den valgte rækkefølge (${formatBytes(data.byteLength)}).`,
    };
  });

  handleOperation(IPC_CHANNELS.compressPdf, 'compress', parseCompressRequest, async ({ source, level }, report) => {
    report('reading', 5, 'Læser PDF…');
    const input = await resolveSource(source);
    const tools = await getToolStatus();

    let engine: ProcessingEngine = 'pdf-lib';
    let data: Uint8Array | null = null;
    let note = '';
    if (tools.qpdfPath !== null) {
      const qpdfPath = tools.qpdfPath;
      try {
        data = await withTempDir(async (dir) => {
          const inputPath = join(dir, 'input.pdf');
          const outputPath = join(dir, 'output.pdf');
          await writeFile(inputPath, input.data);
          const stop = startHeartbeat(report, `Komprimerer med QPDF (${level})…`, 15, 90);
          try {
            await compressWithQpdf(qpdfPath, inputPath, outputPath, level);
          } finally {
            stop();
          }
          const output = await readFile(outputPath);
          return new Uint8Array(output.buffer, output.byteOffset, output.byteLength);
        });
        engine = 'qpdf';
      } catch (error: unknown) {
        if (!(error instanceof ToolError)) throw error;
        // QPDF afviste filen – prøv den indbyggede komprimering i stedet.
        note = ' QPDF kunne ikke behandle filen, så den indbyggede komprimering blev brugt.';
      }
    } else {
      note = ' QPDF er ikke installeret, så den indbyggede komprimering blev brugt.';
    }
    if (data === null) {
      report('processing', 40, 'Komprimerer med indbygget motor…');
      data = await compressPdfBuffer(input);
      engine = 'pdf-lib';
    }
    if (data.byteLength >= input.data.byteLength) data = input.data;

    const before = input.data.byteLength;
    const after = data.byteLength;
    const percent = before > 0 ? Math.round(((before - after) / before) * 100) : 0;
    const message =
      after >= before
        ? `Ingen besparelse: filen er stadig ${formatBytes(before)}.${note}`
        : percent < 1
          ? `Kun minimal besparelse (${formatBytes(before)} → ${formatBytes(after)}).${engine === 'qpdf' && level !== 'high' ? ' Prøv niveauet "Kraftig".' : ''}${note}`
          : `Komprimeret fra ${formatBytes(before)} til ${formatBytes(after)} (−${percent} %).${note}`;
    return { engine, data, inputBytes: before, message };
  });

  handleOperation(IPC_CHANNELS.encryptPdf, 'encrypt', parseEncryptRequest, async (request, report) => {
    const tools = await getToolStatus();
    if (tools.qpdfPath === null) {
      throw new EngineUnavailableError('Kryptering kræver QPDF 11.7 eller nyere. Installér QPDF og genstart programmet.');
    }
    if (!tools.qpdfSupportsEncryption) {
      throw new EngineUnavailableError(
        `Den installerede QPDF (${tools.qpdfVersion ?? 'ukendt version'}) er for gammel. Kryptering kræver QPDF 11.7 eller nyere.`,
      );
    }
    const qpdfPath = tools.qpdfPath;
    const { source, userPassword, ownerPassword, permissions } = request;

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
      message: userPassword.length > 0 ? 'PDF krypteret med AES-256 og adgangskode.' : 'PDF krypteret med AES-256 (rettigheder låst).',
    };
  });

  handleOperation(IPC_CHANNELS.runOcr, 'ocr', parseOcrRequest, async ({ source, languages, deskew }, report) => {
    const tools = await getToolStatus();
    if (tools.ocrmypdfPath === null || tools.tesseractPath === null) {
      throw new EngineUnavailableError(
        tools.ocrmypdfPath === null
          ? 'OCR kræver OCRmyPDF og Tesseract. Installér dem og genstart programmet.'
          : 'OCR kræver Tesseract. Installér Tesseract og genstart programmet.',
      );
    }
    const missing = missingOcrLanguages(languages, tools.tesseractLanguages);
    if (missing.length > 0) throw new EngineUnavailableError(missingLanguageMessage(missing));
    const ocrmypdfPath = tools.ocrmypdfPath;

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

  handle<OpenFilesResult>(IPC_CHANNELS.convertToPdfDialog, async (event) => {
    try {
      const tools = await getToolStatus();
      if (tools.sofficePath === null) {
        return errorResult(
          'ENGINE_UNAVAILABLE',
          'Konvertering af Word, Excel og PowerPoint kræver LibreOffice. Installér LibreOffice og genstart programmet.',
        );
      }
      const sofficePath = tools.sofficePath;
      const options: OpenDialogOptions = {
        title: 'Konvertér til PDF',
        defaultPath: dialogDirectory(),
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Office-dokumenter', extensions: [...OFFICE_EXTENSIONS] }],
      };
      const win = parentWindow(event);
      const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (picked.canceled || picked.filePaths.length === 0) return { status: 'canceled' };
      const firstPath = picked.filePaths[0];
      if (firstPath !== undefined) rememberDirectory(firstPath);

      const taskId = randomUUID();
      const report = createProgressReporter(event.sender, taskId, 'convert');
      const files: OpenedPdfFile[] = [];
      const rejected: RejectedFile[] = [];
      const total = picked.filePaths.length;
      report('queued', 0, 'Starter LibreOffice…');
      for (let i = 0; i < total; i += 1) {
        const source = picked.filePaths[i]!;
        const name = basename(source);
        const extension = extname(source).slice(1).toLowerCase();
        report('processing', (i / total) * 100, `Konverterer ${name} (${i + 1} af ${total})…`);
        try {
          if (!OFFICE_EXTENSIONS.includes(extension)) throw new FileAccessError('READ_FAILED', `"${name}" er ikke et understøttet Office-dokument.`);
          const info = await stat(source);
          if (info.size > MAX_PDF_FILE_SIZE_BYTES) throw new FileAccessError('FILE_TOO_LARGE', `"${name}" er større end 1 GB.`);
          const pdf = await withTempDir(async (dir) => {
            // Arbejd på en kopi med et neutralt navn (undgår specialtegn og fillåse).
            const input = join(dir, `dokument.${extension}`);
            await writeFile(input, await readFile(source));
            const output = await convertWithLibreOffice(sofficePath, input, dir, join(dir, 'profil'));
            const buffer = await readFile(output);
            return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
          });
          if (!looksLikePdf(pdf)) throw new ToolError(`LibreOffice lavede ikke en gyldig PDF af "${name}".`);
          files.push({ filePath: null, fileName: `${basename(name, extname(name))}.pdf`, sizeBytes: pdf.byteLength, data: pdf });
        } catch (error: unknown) {
          const failure = toErrorResult(error);
          rejected.push({ fileName: name, errorCode: failure.errorCode, message: failure.message });
        }
      }
      if (files.length === 0) {
        report('failed', 100, rejected[0]?.message ?? 'Ingen filer kunne konverteres.');
        return errorResult('ENGINE_FAILED', rejected.map((r) => r.message).join(' ') || 'Ingen filer kunne konverteres.');
      }
      report('done', 100, `${files.length} fil${files.length === 1 ? '' : 'er'} konverteret til PDF.`);
      return { status: 'opened', files, rejected };
    } catch (error: unknown) {
      return toErrorResult(error);
    }
  });

  handle<EngineCapabilities>(IPC_CHANNELS.getCapabilities, async () => {
    const tools = await getToolStatus();
    const platform = process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux';
    return {
      runtime: 'electron',
      platform,
      qpdf: tools.qpdfPath !== null,
      ocr: tools.ocrmypdfPath !== null && tools.tesseractPath !== null,
      office: tools.sofficePath !== null,
      canConvertOffice: tools.sofficePath !== null,
      canMerge: true,
      canCompress: true,
      canEncrypt: tools.qpdfPath !== null && tools.qpdfSupportsEncryption,
      canRunOcr: tools.ocrmypdfPath !== null && tools.tesseractPath !== null && tools.tesseractLanguages.length > 0,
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
    if (!isRendererUrl(url)) event.preventDefault();
  });

  if (DEV_SERVER_URL !== undefined) {
    void win.loadURL(DEV_SERVER_URL);
  } else {
    void win.loadURL(RENDERER_INDEX_URL);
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
    registerAppProtocol();
    registerIpcHandlers();
    void getToolStatus(); // Varm cachen op i baggrunden.
    mainWindow = createMainWindow();
    if (process.env['IPDF_SMOKE_TEST'] === '1') runSmokeTest(mainWindow);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
