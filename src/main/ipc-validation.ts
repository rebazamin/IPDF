/**
 * Runtime-validering af alt, der kommer ind over IPC.
 * Renderer-processen betragtes som ikke-betroet: TypeScript-typer
 * forsvinder ved kørsel, så hvert felt kontrolleres eksplicit.
 */
import {
  DEFAULT_OCR_LANGUAGES,
  MAX_PDF_FILE_SIZE_BYTES,
  type CompressionLevel,
  type CompressPdfRequest,
  type EncryptPdfRequest,
  type MergePdfsRequest,
  type OcrRequest,
  type PdfPermissions,
  type PdfSource,
  type SaveFileDialogRequest,
  type SaveFileRequest,
} from '../shared/types';

export class ValidationError extends Error {
  constructor(
    message: string,
    readonly code: 'INVALID_INPUT' | 'FILE_TOO_LARGE' = 'INVALID_INPUT',
  ) {
    super(message);
    this.name = 'ValidationError';
  }
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown, label: string): UnknownRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ValidationError(`${label} skal være et objekt.`);
  }
  return value as UnknownRecord;
}

function readString(
  record: UnknownRecord,
  key: string,
  options: { maxLength: number; allowEmpty: boolean },
): string {
  const value = record[key];
  if (typeof value !== 'string') throw new ValidationError(`"${key}" skal være tekst.`);
  if (!options.allowEmpty && value.trim().length === 0) {
    throw new ValidationError(`"${key}" må ikke være tom.`);
  }
  if (value.length > options.maxLength) {
    throw new ValidationError(`"${key}" er for lang (maks. ${options.maxLength} tegn).`);
  }
  if (value.includes('\0')) throw new ValidationError(`"${key}" indeholder ugyldige tegn.`);
  return value;
}

function readBoolean(record: UnknownRecord, key: string): boolean {
  const value = record[key];
  if (typeof value !== 'boolean') throw new ValidationError(`"${key}" skal være true/false.`);
  return value;
}

function readBytes(record: UnknownRecord, key: string): Uint8Array {
  const value = record[key];
  if (!(value instanceof Uint8Array)) {
    throw new ValidationError(`"${key}" skal være binære data (Uint8Array).`);
  }
  if (value.byteLength === 0) throw new ValidationError(`"${key}" er tom.`);
  if (value.byteLength > MAX_PDF_FILE_SIZE_BYTES) {
    throw new ValidationError('Filen er for stor.', 'FILE_TOO_LARGE');
  }
  return value;
}

const TASK_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function readTaskId(record: UnknownRecord): string | undefined {
  const value = record['taskId'];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !TASK_ID_PATTERN.test(value)) {
    throw new ValidationError('"taskId" må kun indeholde A-Z, 0-9, "_" og "-" (maks. 64 tegn).');
  }
  return value;
}

export function parseSource(value: unknown): PdfSource {
  const record = asRecord(value, 'source');
  const kind = record['kind'];
  if (kind === 'path') {
    return { kind: 'path', filePath: readString(record, 'filePath', { maxLength: 4096, allowEmpty: false }) };
  }
  if (kind === 'buffer') {
    return {
      kind: 'buffer',
      fileName: readString(record, 'fileName', { maxLength: 255, allowEmpty: false }),
      data: readBytes(record, 'data'),
    };
  }
  throw new ValidationError('"source.kind" skal være "path" eller "buffer".');
}

export function parseSaveFileDialogRequest(value: unknown): SaveFileDialogRequest {
  const record = asRecord(value, 'request');
  return {
    defaultFileName: readString(record, 'defaultFileName', { maxLength: 255, allowEmpty: false }),
    data: readBytes(record, 'data'),
  };
}

export function parseSaveFileRequest(value: unknown): SaveFileRequest {
  const record = asRecord(value, 'request');
  return {
    filePath: readString(record, 'filePath', { maxLength: 4096, allowEmpty: false }),
    data: readBytes(record, 'data'),
  };
}

const MAX_MERGE_SOURCES = 500;

export function parseMergeRequest(value: unknown): MergePdfsRequest {
  const record = asRecord(value, 'request');
  const sources = record['sources'];
  if (!Array.isArray(sources)) throw new ValidationError('"sources" skal være en liste.');
  if (sources.length < 2) throw new ValidationError('Vælg mindst to PDF-filer at flette.');
  if (sources.length > MAX_MERGE_SOURCES) {
    throw new ValidationError(`Der kan højst flettes ${MAX_MERGE_SOURCES} filer ad gangen.`);
  }
  const taskId = readTaskId(record);
  return { ...(taskId !== undefined ? { taskId } : {}), sources: sources.map(parseSource) };
}

const COMPRESSION_LEVELS: readonly CompressionLevel[] = ['low', 'medium', 'high'];

export function parseCompressRequest(value: unknown): CompressPdfRequest {
  const record = asRecord(value, 'request');
  const level = record['level'];
  if (typeof level !== 'string' || !COMPRESSION_LEVELS.includes(level as CompressionLevel)) {
    throw new ValidationError('"level" skal være "low", "medium" eller "high".');
  }
  const taskId = readTaskId(record);
  return {
    ...(taskId !== undefined ? { taskId } : {}),
    source: parseSource(record['source']),
    level: level as CompressionLevel,
  };
}

/** Adgangskoder skrives linje for linje i en QPDF-argumentfil og må derfor ikke indeholde linjeskift. */
function readPassword(record: UnknownRecord, key: string, allowEmpty: boolean): string {
  const value = readString(record, key, { maxLength: 127, allowEmpty });
  if (/[\r\n]/.test(value)) throw new ValidationError(`"${key}" må ikke indeholde linjeskift.`);
  return value;
}

function parsePermissions(value: unknown): PdfPermissions {
  const record = asRecord(value, 'permissions');
  return {
    printing: readBoolean(record, 'printing'),
    copying: readBoolean(record, 'copying'),
    modifying: readBoolean(record, 'modifying'),
    annotating: readBoolean(record, 'annotating'),
    fillingForms: readBoolean(record, 'fillingForms'),
  };
}

export function parseEncryptRequest(value: unknown): EncryptPdfRequest {
  const record = asRecord(value, 'request');
  const userPassword = readPassword(record, 'userPassword', true);
  const ownerPassword = readPassword(record, 'ownerPassword', false);
  if (ownerPassword.length < 4) {
    throw new ValidationError('Ejer-adgangskoden skal være på mindst 4 tegn.');
  }
  const taskId = readTaskId(record);
  return {
    ...(taskId !== undefined ? { taskId } : {}),
    source: parseSource(record['source']),
    userPassword,
    ownerPassword,
    permissions: parsePermissions(record['permissions']),
  };
}

const OCR_LANGUAGE_PATTERN = /^[a-z]{3}(_[a-z]{2,8})?$/;

export function parseOcrRequest(value: unknown): OcrRequest {
  const record = asRecord(value, 'request');
  const rawLanguages = record['languages'];
  let languages: string[];
  if (rawLanguages === undefined) {
    languages = [...DEFAULT_OCR_LANGUAGES];
  } else {
    if (!Array.isArray(rawLanguages) || rawLanguages.length === 0 || rawLanguages.length > 8) {
      throw new ValidationError('"languages" skal være en liste med 1–8 sprogkoder.');
    }
    languages = rawLanguages.map((lang: unknown) => {
      if (typeof lang !== 'string' || !OCR_LANGUAGE_PATTERN.test(lang)) {
        throw new ValidationError(`Ugyldig OCR-sprogkode: ${String(lang)}`);
      }
      return lang;
    });
  }
  const taskId = readTaskId(record);
  return {
    ...(taskId !== undefined ? { taskId } : {}),
    source: parseSource(record['source']),
    languages,
    deskew: readBoolean(record, 'deskew'),
  };
}
