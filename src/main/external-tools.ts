/**
 * Integration med eksterne kommandolinjeværktøjer (QPDF og OCRmyPDF).
 *
 * Værktøjerne er valgfrie. Findes de ikke, melder getToolStatus() false,
 * og IPC-laget returnerer et sikkert fallback-svar i stedet for at crashe.
 *
 * Søgeorden for binærfiler:
 *   1. <app-resources>/bin  (hvis I senere vil bundle værktøjerne med appen)
 *   2. PATH (+ Homebrew-mapper på macOS, da Finder-startede apps har kort PATH)
 *
 * Processer startes altid med spawn() og en argumentliste – aldrig via shell.
 */
import { spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import { access, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CompressionLevel, PdfPermissions } from '../shared/types';

export interface ToolRunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError: string | null;
}

export interface ToolStatus {
  qpdfPath: string | null;
  qpdfVersion: string | null;
  /** QPDF ≥ 11.7 kræves til kryptering (--user-password=/--owner-password=). */
  qpdfSupportsEncryption: boolean;
  ocrmypdfPath: string | null;
  ocrmypdfVersion: string | null;
  tesseractPath: string | null;
  /** Installerede Tesseract-sprogpakker (fx 'dan', 'eng'). */
  tesseractLanguages: readonly string[];
  /** LibreOffice (soffice) til konvertering af Office-dokumenter. */
  sofficePath: string | null;
}

const OUTPUT_TAIL_LIMIT = 16_000;

export function runTool(file: string, args: readonly string[], timeoutMs: number): Promise<ToolRunResult> {
  return new Promise((resolvePromise) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const finish = (result: ToolRunResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(result);
    };

    const child = spawn(file, [...args], {
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: toolEnvironment(),
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout = (stdout + chunk.toString('utf8')).slice(-OUTPUT_TAIL_LIMIT);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-OUTPUT_TAIL_LIMIT);
    });
    child.on('error', (error: Error) => {
      finish({ exitCode: null, stdout, stderr, timedOut, spawnError: error.message });
    });
    child.on('close', (code: number | null) => {
      finish({ exitCode: code, stdout, stderr, timedOut, spawnError: null });
    });
  });
}

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await access(filePath, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Mapper med versionsnummer i navnet, fx "C:\\Program Files\\qpdf 11.9.0\\bin". */
let windowsToolDirs: string[] = [];

async function discoverWindowsToolDirs(): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const roots = [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], process.env['LOCALAPPDATA']].filter(
    (dir): dir is string => typeof dir === 'string' && dir.length > 0,
  );
  const dirs: string[] = [];
  for (const root of roots) {
    let entries: string[];
    try {
      entries = await readdir(root);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const lower = entry.toLowerCase();
      if (lower.startsWith('qpdf')) dirs.push(join(root, entry, 'bin'));
      if (lower.startsWith('tesseract-ocr')) dirs.push(join(root, entry));
      if (lower.startsWith('libreoffice')) dirs.push(join(root, entry, 'program'));
      if (lower === 'gs') {
        try {
          for (const version of await readdir(join(root, entry))) dirs.push(join(root, entry, version, 'bin'));
        } catch {
          // Ignorér ulæselige mapper.
        }
      }
    }
  }
  return dirs;
}

function searchDirectories(): string[] {
  const dirs: string[] = [];
  if (typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
    dirs.push(join(process.resourcesPath, 'bin'));
  }
  const pathVar = process.env['PATH'] ?? process.env['Path'] ?? '';
  dirs.push(...pathVar.split(delimiter).filter((dir) => dir.length > 0));
  if (process.platform === 'darwin') {
    // Apps startet fra Finder arver en kort PATH uden Homebrew/MacPorts.
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin', '/Applications/LibreOffice.app/Contents/MacOS');
  }
  dirs.push(...windowsToolDirs);
  return [...new Set(dirs)];
}

/**
 * Miljø til børneprocesser. OCRmyPDF starter selv Tesseract og Ghostscript via
 * PATH, så de ekstra søgemapper skal med – ellers fejler OCR i en app startet
 * fra Finder, selv om værktøjerne er installeret med Homebrew.
 */
function toolEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const key = process.platform === 'win32' ? (Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'Path') : 'PATH';
  env[key] = searchDirectories().join(delimiter);
  return env;
}

async function findExecutable(name: string): Promise<string | null> {
  // På Windows kan .cmd/.bat ikke startes uden shell, så kun .exe accepteres.
  const fileName = process.platform === 'win32' ? `${name}.exe` : name;
  for (const dir of searchDirectories()) {
    const candidate = join(dir, fileName);
    if (await isExecutable(candidate)) return candidate;
  }
  return null;
}

function parseVersion(output: string): [number, number] | null {
  const match = /(\d+)\.(\d+)(?:\.\d+)?/.exec(output);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2])];
}

function versionString(output: string): string | null {
  return /(\d+\.\d+(?:\.\d+)?)/.exec(output)?.[1] ?? null;
}

let cachedStatus: Promise<ToolStatus> | null = null;

async function detectTools(): Promise<ToolStatus> {
  windowsToolDirs = await discoverWindowsToolDirs();
  const [qpdfPath, ocrmypdfPath, tesseractPath, sofficeCandidate] = await Promise.all([
    findExecutable('qpdf'),
    findExecutable('ocrmypdf'),
    findExecutable('tesseract'),
    findExecutable('soffice'),
  ]);
  const sofficePath = sofficeCandidate ?? (process.platform === 'linux' ? await findExecutable('libreoffice') : null);

  let qpdfVersion: string | null = null;
  let qpdfSupportsEncryption = false;
  let verifiedQpdf: string | null = null;
  if (qpdfPath !== null) {
    const result = await runTool(qpdfPath, ['--version'], 10_000);
    const version = parseVersion(result.stdout);
    if (result.exitCode === 0 && version !== null) {
      verifiedQpdf = qpdfPath;
      qpdfVersion = versionString(result.stdout);
      const [major, minor] = version;
      qpdfSupportsEncryption = major > 11 || (major === 11 && minor >= 7);
    }
  }

  let tesseractLanguages: string[] = [];
  let verifiedTesseract: string | null = null;
  if (tesseractPath !== null) {
    const result = await runTool(tesseractPath, ['--list-langs'], 20_000);
    // Tesseract skriver listen til stdout (nyere) eller stderr (ældre versioner).
    const lines = `${result.stdout}\n${result.stderr}`.split(/\r?\n/).map((line) => line.trim());
    tesseractLanguages = lines.filter((line) => /^[a-z]{3}(_[a-z]+)*$/i.test(line) && line !== 'osd');
    if (result.spawnError === null && tesseractLanguages.length > 0) verifiedTesseract = tesseractPath;
  }

  let ocrmypdfVersion: string | null = null;
  let verifiedOcr: string | null = null;
  if (ocrmypdfPath !== null) {
    const result = await runTool(ocrmypdfPath, ['--version'], 30_000);
    if (result.exitCode === 0) {
      verifiedOcr = ocrmypdfPath;
      ocrmypdfVersion = versionString(result.stdout);
    }
  }

  return {
    sofficePath,
    qpdfPath: verifiedQpdf,
    qpdfVersion,
    qpdfSupportsEncryption,
    ocrmypdfPath: verifiedOcr,
    ocrmypdfVersion,
    tesseractPath: verifiedTesseract,
    tesseractLanguages,
  };
}

export function getToolStatus(): Promise<ToolStatus> {
  cachedStatus ??= detectTools();
  return cachedStatus;
}

/** Opretter en privat midlertidig mappe og sletter den altid bagefter. */
export async function withTempDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'pdf-editor-'));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolError';
  }
}

function describeFailure(tool: string, result: ToolRunResult): string {
  if (result.spawnError !== null) return `${tool} kunne ikke startes: ${result.spawnError}`;
  if (result.timedOut) return `${tool} tog for lang tid og blev afbrudt.`;
  const lastLine = result.stderr.trim().split(/\r?\n/).pop() ?? '';
  return `${tool} fejlede (kode ${String(result.exitCode)})${lastLine.length > 0 ? `: ${lastLine}` : '.'}`;
}

/* ------------------------------------------------------------------ */
/* QPDF                                                                */
/* ------------------------------------------------------------------ */

const QPDF_TIMEOUT_MS = 10 * 60 * 1000;

/** QPDF: 0 = OK, 3 = OK med advarsler, 2 = fejl. */
function qpdfSucceeded(result: ToolRunResult): boolean {
  return result.exitCode === 0 || result.exitCode === 3;
}

export async function compressWithQpdf(
  qpdfPath: string,
  inputPath: string,
  outputPath: string,
  level: CompressionLevel,
): Promise<void> {
  // low:    object streams + fjern ubrugte ressourcer (tabsfrit, hurtigt)
  // medium: + genkomprimér alle Flate-streams på niveau 9 (tabsfrit). Niveau 6
  //         kan give STØRRE filer end kilden, hvis den allerede er komprimeret hårdt.
  // high:   + optimér billeder (kan konvertere til JPEG – tabsgivende)
  const args: string[] = ['--object-streams=generate', '--remove-unreferenced-resources=yes'];
  if (level === 'medium' || level === 'high') {
    args.push('--compress-streams=y', '--recompress-flate', '--compression-level=9');
  }
  if (level === 'high') args.push('--optimize-images');
  args.push('--', inputPath, outputPath);

  const result = await runTool(qpdfPath, args, QPDF_TIMEOUT_MS);
  if (!qpdfSucceeded(result)) throw new ToolError(describeFailure('QPDF', result));
}

const yn = (allowed: boolean): string => (allowed ? 'y' : 'n');

/**
 * AES-256-kryptering. Adgangskoder skrives til en argumentfil (@fil) med
 * rettighed 0600 i en privat temp-mappe, så de ikke ses i proceslisten.
 */
export async function encryptWithQpdf(
  qpdfPath: string,
  workDir: string,
  inputPath: string,
  outputPath: string,
  userPassword: string,
  ownerPassword: string,
  permissions: PdfPermissions,
): Promise<void> {
  const argLines = [
    '--encrypt',
    `--user-password=${userPassword}`,
    `--owner-password=${ownerPassword}`,
    '--bits=256',
    `--print=${permissions.printing ? 'full' : 'none'}`,
    `--extract=${yn(permissions.copying)}`,
    `--accessibility=y`,
    `--modify-other=${yn(permissions.modifying)}`,
    `--assemble=${yn(permissions.modifying)}`,
    `--annotate=${yn(permissions.annotating)}`,
    `--form=${yn(permissions.fillingForms || permissions.annotating)}`,
    '--',
    inputPath,
    outputPath,
  ];
  const argFile = join(workDir, 'args.txt');
  await writeFile(argFile, `${argLines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });

  try {
    const result = await runTool(qpdfPath, [`@${argFile}`], QPDF_TIMEOUT_MS);
    if (!qpdfSucceeded(result)) throw new ToolError(describeFailure('QPDF', result));
  } finally {
    await rm(argFile, { force: true });
  }
}

/* ------------------------------------------------------------------ */
/* OCRmyPDF                                                            */
/* ------------------------------------------------------------------ */

const OCR_TIMEOUT_MS = 60 * 60 * 1000;

const OCR_EXIT_MESSAGES: Readonly<Record<number, string>> = {
  1: 'OCRmyPDF fik ugyldige argumenter.',
  2: 'Inputfilen er ikke en gyldig PDF.',
  3: 'OCRmyPDF mangler en afhængighed (fx Tesseract eller Ghostscript).',
  4: 'OCRmyPDF kunne ikke skrive en gyldig output-PDF.',
  5: 'OCRmyPDF har ikke adgang til filen.',
  6: 'Dokumentet indeholder allerede tekst.',
  7: 'Et underliggende OCR-program fejlede (mangler sprogpakken?).',
  8: 'PDF-filen er krypteret og skal låses op først.',
};

const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  dan: 'dansk',
  eng: 'engelsk',
  swe: 'svensk',
  nor: 'norsk',
  deu: 'tysk',
  fra: 'fransk',
  spa: 'spansk',
  ita: 'italiensk',
  nld: 'hollandsk',
  pol: 'polsk',
  ara: 'arabisk',
  ckb: 'kurdisk (sorani)',
  kmr: 'kurdisk (kurmanji)',
};

function describeLanguages(codes: readonly string[]): string {
  return codes.map((code) => `${LANGUAGE_NAMES[code] ?? code} (${code})`).join(', ');
}

/** Returnerer de valgte sprog, som Tesseract ikke har installeret. */
export function missingOcrLanguages(requested: readonly string[], installed: readonly string[]): string[] {
  return requested.filter((code) => !installed.includes(code));
}

export function missingLanguageMessage(missing: readonly string[]): string {
  return (
    `Sprogpakken til ${describeLanguages(missing)} er ikke installeret i Tesseract. ` +
    'Installér pakken (fx "tesseract-ocr-dan" eller "brew install tesseract-lang") eller fravælg sproget.'
  );
}

export async function ocrWithOcrmypdf(
  ocrmypdfPath: string,
  inputPath: string,
  outputPath: string,
  languages: readonly string[],
  deskew: boolean,
): Promise<void> {
  const args = ['--language', languages.join('+'), '--skip-text', '--output-type', 'pdf'];
  if (deskew) args.push('--deskew');
  args.push('--', inputPath, outputPath);

  const result = await runTool(ocrmypdfPath, args, OCR_TIMEOUT_MS);
  if (result.exitCode === 0) return;

  // OCRmyPDF navngiver selv de manglende sprog, hvis listen ændrede sig efter opstart.
  const languageError = /language data for the following requested languages:\s*([\w+, ]+)/i.exec(result.stderr);
  if (languageError?.[1] !== undefined) {
    const missing = languageError[1].split(/[\s,+]+/).filter((code) => code.length > 0);
    throw new ToolError(missingLanguageMessage(missing));
  }
  const known = result.exitCode !== null ? OCR_EXIT_MESSAGES[result.exitCode] : undefined;
  throw new ToolError(known ?? describeFailure('OCRmyPDF', result));
}

/* ------------------------------------------------------------------ */
/* LibreOffice                                                         */
/* ------------------------------------------------------------------ */

const OFFICE_TIMEOUT_MS = 3 * 60 * 1000;

/**
 * Konverterer ét dokument til PDF. Kører med en privat brugerprofil i temp-mappen,
 * så konverteringen virker, selv om LibreOffice allerede er åben på maskinen.
 * Returnerer stien til den færdige PDF.
 */
export async function convertWithLibreOffice(
  sofficePath: string,
  inputPath: string,
  outDir: string,
  profileDir: string,
): Promise<string> {
  const args = [
    `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
    '--headless',
    '--norestore',
    '--nolockcheck',
    '--nodefault',
    '--nofirststartwizard',
    '--convert-to',
    'pdf',
    '--outdir',
    outDir,
    inputPath,
  ];
  const result = await runTool(sofficePath, args, OFFICE_TIMEOUT_MS);
  const output = join(outDir, `${basename(inputPath, extname(inputPath))}.pdf`);
  try {
    await access(output, fsConstants.F_OK);
    return output;
  } catch {
    throw new ToolError(
      result.timedOut
        ? 'LibreOffice tog for lang tid og blev afbrudt.'
        : `LibreOffice kunne ikke konvertere filen${result.exitCode !== 0 ? ` (kode ${String(result.exitCode)})` : ''}.`,
    );
  }
}
