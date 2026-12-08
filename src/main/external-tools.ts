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
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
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
  /** QPDF ≥ 11.7 kræves til kryptering (--user-password=/--owner-password=). */
  qpdfSupportsEncryption: boolean;
  ocrmypdfPath: string | null;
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

function searchDirectories(): string[] {
  const dirs: string[] = [];
  if (typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
    dirs.push(join(process.resourcesPath, 'bin'));
  }
  const pathVar = process.env['PATH'] ?? process.env['Path'] ?? '';
  dirs.push(...pathVar.split(delimiter).filter((dir) => dir.length > 0));
  if (process.platform === 'darwin') {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin');
  }
  if (process.platform === 'win32') {
    const programFiles = process.env['ProgramFiles'];
    if (programFiles !== undefined) {
      dirs.push(join(programFiles, 'qpdf', 'bin'));
    }
  }
  return [...new Set(dirs)];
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

let cachedStatus: Promise<ToolStatus> | null = null;

async function detectTools(): Promise<ToolStatus> {
  const [qpdfPath, ocrmypdfPath] = await Promise.all([findExecutable('qpdf'), findExecutable('ocrmypdf')]);

  let qpdfSupportsEncryption = false;
  if (qpdfPath !== null) {
    const result = await runTool(qpdfPath, ['--version'], 10_000);
    const version = parseVersion(result.stdout);
    if (version !== null) {
      const [major, minor] = version;
      qpdfSupportsEncryption = major > 11 || (major === 11 && minor >= 7);
    }
  }

  let verifiedOcr: string | null = null;
  if (ocrmypdfPath !== null) {
    const result = await runTool(ocrmypdfPath, ['--version'], 20_000);
    if (result.exitCode === 0) verifiedOcr = ocrmypdfPath;
  }

  return { qpdfPath, qpdfSupportsEncryption, ocrmypdfPath: verifiedOcr };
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
  const args: string[] = ['--object-streams=generate', '--remove-unreferenced-resources=yes'];
  if (level === 'medium' || level === 'high') {
    args.push('--compress-streams=y', '--recompress-flate');
    args.push(`--compression-level=${level === 'high' ? '9' : '6'}`);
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
  const known = result.exitCode !== null ? OCR_EXIT_MESSAGES[result.exitCode] : undefined;
  throw new ToolError(known ?? describeFailure('OCRmyPDF', result));
}
