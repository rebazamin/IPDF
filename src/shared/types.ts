/**
 * Fælles datakontrakt mellem Electron Main, Preload og React-renderer.
 *
 * KOORDINATSYSTEM (gælder alle annotationer):
 *   - Enhed: PDF-punkter (1 pt = 1/72 tomme) i sidens UROTEREDE koordinatrum.
 *   - Origo: øverste venstre hjørne af sidens MediaBox, y vokser nedad (som CSS).
 *   - Zoom og sidens visningsrotation påvirker IKKE de gemte værdier.
 *   Konvertering til pdf-lib (origo nederst til venstre) sker i src/renderer/engines.
 *
 * Filen må kun indeholde typer og rene konstanter, så den kan importeres
 * sikkert fra både Node (main), sandboxed preload og browseren.
 */

/* ------------------------------------------------------------------ */
/* Værktøjer og annotationer                                           */
/* ------------------------------------------------------------------ */

export type ToolType =
  | 'select'
  | 'text'
  | 'highlight'
  | 'draw'
  | 'signature'
  | 'image'
  | 'redact'
  | 'form-text'
  | 'form-checkbox';

/** Værktøjer der kan skabe en annotation (alt undtagen 'select'). */
export type AnnotationType = Exclude<ToolType, 'select'>;

/** Farve som #RRGGBB eller #RRGGBBAA. */
export type HexColor = `#${string}`;

export interface PdfPoint {
  readonly x: number;
  readonly y: number;
}

export interface PdfRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PdfAnnotation {
  /** Unik id (crypto.randomUUID()). */
  id: string;
  type: AnnotationType;
  /** 1-baseret sidenummer. */
  pageNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
  color: HexColor;
  /** Stregbredde i pt (draw, signature, redact-kant, highlight-kant). */
  strokeWidth: number;
  /** Skriftstørrelse i pt (text, form-text). */
  fontSize?: number;
  /** 'Helvetica' | 'Times' | 'Courier' (søgbar PDF-tekst) eller 'embedded:<navn>' (dokumentets egen font). */
  fontFamily?: string;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  /**
   * Dækfarve bag teksten. Sættes, når eksisterende tekst i PDF'en redigeres eller
   * slettes: den oprindelige tekst dækkes af denne farve, og den nye tekst tegnes ovenpå.
   */
  background?: HexColor;
  /**
   * Tekstens retning i PDF'en (grader mod uret, som i PDF). 0 = vandret.
   * Bruges på sider med /Rotate, hvor teksten er drejet i filen men vises vandret.
   */
  textRotation?: PageRotation;
  /**
   * Indhold afhængigt af type:
   *  - text / form-text: teksten
   *  - form-checkbox: 'true' | 'false'
   *  - image / signature (billede): data-URL (data:image/png;base64,...)
   */
  content?: string;
  /** Frihåndsstreg (draw / signature), absolutte sidekoordinater. */
  points?: PdfPoint[];
}

/* ------------------------------------------------------------------ */
/* Mål & præcision                                                     */
/* ------------------------------------------------------------------ */

export type MeasureKind = 'distance' | 'perimeter' | 'area';

/** En måling i samme koordinatsystem som annotationer (PDF-punkter, urotereret side). */
export interface PdfMeasurement {
  id: string;
  kind: MeasureKind;
  pageNumber: number;
  /** distance: 2 punkter. perimeter: ≥ 2 punkter (åben polylinje). area: ≥ 3 punkter (lukket polygon). */
  points: PdfPoint[];
  color: HexColor;
}

/**
 * Hjælpelinje på en side. axis 'x' = lodret linje ved x = position i den
 * uroterede side; 'y' = vandret linje ved y = position. Ved siderotation følger
 * linjen siden, præcis som annotationer.
 */
export interface PdfGuide {
  id: string;
  pageNumber: number;
  axis: 'x' | 'y';
  position: number;
}

export type LengthUnit = 'mm' | 'cm' | 'm';

/** Tegningens målestok – gælder hele dokumentet. */
export interface DrawingScale {
  /** Virkelige millimeter pr. PDF-punkt. 1:1 = 25,4 / 72. */
  mmPerPoint: number;
  /** Visningsnavn, fx "1:100" eller "Kalibreret". */
  label: string;
  unit: LengthUnit;
}

/** 1:1 på papir, vist i millimeter. */
export const PAPER_SCALE: Readonly<DrawingScale> = { mmPerPoint: 25.4 / 72, label: '1:1', unit: 'mm' };

/* ------------------------------------------------------------------ */
/* Dokument og sider                                                   */
/* ------------------------------------------------------------------ */

export type PageRotation = 0 | 90 | 180 | 270;

export interface PdfPageInfo {
  /** 1-baseret, svarer til sidens position i originalfilen. */
  pageNumber: number;
  rotation: PageRotation;
  /** Markeret til sletning – fjernes først ved eksport. */
  isDeleted: boolean;
  /** null = brug sidens oprindelige MediaBox/CropBox. */
  cropBox: PdfRect | null;
}

export interface PdfDocumentState {
  id: string;
  fileName: string;
  /** null når filen er åbnet i browseren (ingen adgang til filsystemet). */
  filePath: string | null;
  totalPages: number;
  pages: PdfPageInfo[];
  annotations: PdfAnnotation[];
  measurements: PdfMeasurement[];
  guides: PdfGuide[];
  scale: DrawingScale;
  /** 1 = 100 %. */
  zoom: number;
  /** 1-baseret. */
  activePage: number;
  isDirty: boolean;
}

/* ------------------------------------------------------------------ */
/* Filer                                                               */
/* ------------------------------------------------------------------ */

export interface OpenedPdfFile {
  /** Absolut sti i Electron. null i browser-preview. */
  filePath: string | null;
  fileName: string;
  sizeBytes: number;
  data: Uint8Array;
}

export type ErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_A_PDF'
  | 'FILE_TOO_LARGE'
  | 'READ_FAILED'
  | 'WRITE_FAILED'
  | 'PATH_NOT_ALLOWED'
  | 'ENGINE_UNAVAILABLE'
  | 'ENGINE_FAILED'
  | 'PASSWORD_PROTECTED'
  | 'NOT_SUPPORTED_IN_BROWSER'
  | 'UNKNOWN';

export interface ErrorResult {
  status: 'error';
  errorCode: ErrorCode;
  message: string;
}

export interface CanceledResult {
  status: 'canceled';
}

export type OpenFileResult =
  | { status: 'opened'; file: OpenedPdfFile }
  | CanceledResult
  | ErrorResult;

export type OpenFilesResult =
  | { status: 'opened'; files: OpenedPdfFile[]; rejected: RejectedFile[] }
  | CanceledResult
  | ErrorResult;

export interface RejectedFile {
  fileName: string;
  errorCode: ErrorCode;
  message: string;
}

export interface SaveFileDialogRequest {
  /** Foreslået filnavn, fx "kontrakt-underskrevet.pdf". */
  defaultFileName: string;
  data: Uint8Array;
}

export interface SaveFileRequest {
  /** Skal være en sti, der tidligere er åbnet eller gemt via en dialog. */
  filePath: string;
  data: Uint8Array;
}

export type SaveFileResult =
  | { status: 'saved'; filePath: string | null; fileName: string; bytesWritten: number }
  | CanceledResult
  | ErrorResult;

/* ------------------------------------------------------------------ */
/* Tunge PDF-operationer                                               */
/* ------------------------------------------------------------------ */

/**
 * Kilde til en operation. 'path' er kun tilladt for stier, som brugeren
 * selv har valgt i en native dialog i denne session.
 */
export type PdfSource =
  | { kind: 'path'; filePath: string }
  | { kind: 'buffer'; fileName: string; data: Uint8Array };

export type PdfOperation = 'merge' | 'compress' | 'encrypt' | 'ocr' | 'convert';

export type ProcessingEngine = 'pdf-lib' | 'qpdf' | 'ocrmypdf' | 'libreoffice';

export interface TaskRequestBase {
  /** Valgfri id, så UI kan koble progress-events til opgaven. */
  taskId?: string;
}

export interface MergePdfsRequest extends TaskRequestBase {
  /** Mindst 2 kilder, flettes i den angivne rækkefølge. */
  sources: PdfSource[];
}

export type CompressionLevel = 'low' | 'medium' | 'high';

export interface CompressPdfRequest extends TaskRequestBase {
  source: PdfSource;
  level: CompressionLevel;
}

export interface PdfPermissions {
  printing: boolean;
  copying: boolean;
  modifying: boolean;
  annotating: boolean;
  fillingForms: boolean;
}

export interface EncryptPdfRequest extends TaskRequestBase {
  source: PdfSource;
  /** Kræves for at åbne filen. Tom streng = kan åbnes uden kode. */
  userPassword: string;
  /** Kræves for at ændre rettigheder. Skal være udfyldt. */
  ownerPassword: string;
  permissions: PdfPermissions;
}

export interface OcrRequest extends TaskRequestBase {
  source: PdfSource;
  /** Tesseract-sprogkoder, fx ['dan', 'eng']. */
  languages: string[];
  /** Ret skæve scanninger op. */
  deskew: boolean;
}

export type PdfOperationResult =
  | {
      status: 'success';
      taskId: string;
      engine: ProcessingEngine;
      data: Uint8Array;
      inputBytes: number;
      outputBytes: number;
      message: string;
    }
  | (ErrorResult & { taskId: string });

export type TaskStage = 'queued' | 'reading' | 'processing' | 'writing' | 'done' | 'failed';

export interface TaskProgressEvent {
  taskId: string;
  operation: PdfOperation;
  stage: TaskStage;
  /** 0–100. */
  percent: number;
  message: string;
}

export type ProgressListener = (event: TaskProgressEvent) => void;
export type Unsubscribe = () => void;

export interface EngineCapabilities {
  runtime: 'electron' | 'browser';
  platform: 'win32' | 'darwin' | 'linux' | 'browser';
  /** QPDF fundet: bedre komprimering + kryptering. */
  qpdf: boolean;
  /** OCRmyPDF fundet: OCR mulig. */
  ocr: boolean;
  /** LibreOffice fundet: Word/Excel/PowerPoint kan konverteres til PDF. */
  office: boolean;
  canMerge: boolean;
  canCompress: boolean;
  canEncrypt: boolean;
  canRunOcr: boolean;
  canConvertOffice: boolean;
  maxFileSizeBytes: number;
}

/* ------------------------------------------------------------------ */
/* API eksponeret på window.electronAPI                                */
/* ------------------------------------------------------------------ */

export interface ElectronPdfApi {
  openFileDialog(): Promise<OpenFileResult>;
  openMultipleFilesDialog(): Promise<OpenFilesResult>;
  /** "Gem som…": viser dialog og skriver filen. */
  saveFileDialog(request: SaveFileDialogRequest): Promise<SaveFileResult>;
  /** "Gem" (Ctrl/Cmd+S) til en kendt sti uden dialog. */
  saveFile(request: SaveFileRequest): Promise<SaveFileResult>;
  mergePdfs(request: MergePdfsRequest): Promise<PdfOperationResult>;
  compressPdf(request: CompressPdfRequest): Promise<PdfOperationResult>;
  encryptPdf(request: EncryptPdfRequest): Promise<PdfOperationResult>;
  runOcr(request: OcrRequest): Promise<PdfOperationResult>;
  /** Vælg Office-dokumenter (Word, Excel, PowerPoint m.fl.) og konvertér dem til PDF med LibreOffice. */
  convertToPdfDialog(): Promise<OpenFilesResult>;
  getCapabilities(): Promise<EngineCapabilities>;
  /** Lyt til progress fra lange opgaver. Returnerer en afmeldingsfunktion. */
  onProgress(listener: ProgressListener): Unsubscribe;
}

/* ------------------------------------------------------------------ */
/* Konstanter                                                          */
/* ------------------------------------------------------------------ */

export const IPC_CHANNELS = {
  openFileDialog: 'pdf:open-file-dialog',
  openMultipleFilesDialog: 'pdf:open-multiple-files-dialog',
  saveFileDialog: 'pdf:save-file-dialog',
  saveFile: 'pdf:save-file',
  mergePdfs: 'pdf:merge',
  compressPdf: 'pdf:compress',
  encryptPdf: 'pdf:encrypt',
  runOcr: 'pdf:ocr',
  convertToPdfDialog: 'pdf:convert-office-dialog',
  getCapabilities: 'app:get-capabilities',
  progress: 'task:progress',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

/** 1 GiB – større filer afvises før de sendes over IPC. */
export const MAX_PDF_FILE_SIZE_BYTES = 1024 * 1024 * 1024;

/** Filtyper, LibreOffice kan konvertere til PDF. */
export const OFFICE_EXTENSIONS: readonly string[] = [
  'doc', 'docx', 'odt', 'rtf', 'txt', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp',
];

export const DEFAULT_OCR_LANGUAGES: readonly string[] = ['dan', 'eng'];

export const DEFAULT_PERMISSIONS: Readonly<PdfPermissions> = {
  printing: true,
  copying: true,
  modifying: false,
  annotating: true,
  fillingForms: true,
};

/** Hurtigt tjek af PDF-signatur ("%PDF-" inden for de første 1024 bytes). */
export function looksLikePdf(data: Uint8Array): boolean {
  const limit = Math.min(data.length - 5, 1024);
  for (let i = 0; i <= limit; i += 1) {
    if (
      data[i] === 0x25 && // %
      data[i + 1] === 0x50 && // P
      data[i + 2] === 0x44 && // D
      data[i + 3] === 0x46 && // F
      data[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}
