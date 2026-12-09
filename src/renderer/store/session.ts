import { useEffect } from 'react';
import { create } from 'zustand';
import {
  DEFAULT_OCR_LANGUAGES,
  MAX_PDF_FILE_SIZE_BYTES,
  PAPER_SCALE,
  type CompressionLevel,
  type DrawingScale,
  type EngineCapabilities,
  type OpenedPdfFile,
  type PdfAnnotation,
  type PdfDocumentState,
  type PdfGuide,
  type PdfMeasurement,
  type PdfOperationResult,
  type PdfPageInfo,
  type PdfPermissions,
  type PdfSource,
  type TaskProgressEvent,
  type ToolType,
} from '../../shared/types';
import { PDFDocument } from 'pdf-lib';
import { createBlankPdf, imagesToPdf, type ImagePageMode, type Orientation, type PaperSize } from '../engines/create';
import { acquireDocument, type LoadedDocument } from '../engines/document';
import { rotationOf } from '../engines/coordinates';
import { exportDocument } from '../engines/exportDocument';
import { getPdfApi } from '../platform/pdf-api';

export interface PageSize {
  width: number;
  height: number;
}
export type ToastTone = 'info' | 'success' | 'error';
export interface Toast {
  id: string;
  tone: ToastTone;
  message: string;
}
export interface ProtectOptions {
  userPassword: string;
  ownerPassword: string;
  permissions: PdfPermissions;
}
export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 4;
export const ZOOM_STEPS: readonly number[] = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

type Edits = Pick<PdfDocumentState, 'pages' | 'annotations' | 'measurements' | 'guides' | 'scale'>;
export type MeasureTool = 'distance' | 'perimeter' | 'area' | 'calibrate';
interface Version extends Edits {
  data: Uint8Array;
  protection: ProtectOptions | null;
}
interface Backing {
  data: Uint8Array;
  pageSizes: PageSize[];
  loaded: LoadedDocument;
  release: () => void;
}
type Revision = Edits & Pick<Backing, 'data'>;
export interface StudioDocument extends Backing {
  state: PdfDocumentState;
  past: Revision[];
  future: Revision[];
  saved: Version | null;
  selectedAnnotationId: string | null;
  protection: ProtectOptions | null;
}
interface SessionData {
  documents: StudioDocument[];
  activeDocumentId: string | null;
  activeTool: ToolType;
  /** Aktivt måleværktøj (overtager musen fra annotationsværktøjerne), eller null. */
  measureTool: MeasureTool | null;
  selectedMeasurementId: string | null;
  /** Kalibrering venter på brugerens virkelige længde for en målt linje (PDF-punkter). */
  pendingCalibration: { lengthPt: number } | null;
  snapEnabled: boolean;
  showGrid: boolean;
  showRulers: boolean;
  capabilities: EngineCapabilities | null;
  tasks: TaskProgressEvent[];
  toasts: Toast[];
}

function active(): StudioDocument | null {
  const s = useStudioStore.getState();
  return s.documents.find((d) => d.state.id === s.activeDocumentId) ?? null;
}

function update(id: string, change: (doc: StudioDocument) => StudioDocument) {
  useStudioStore.setState((s) => ({ documents: s.documents.map((d) => (d.state.id === id ? change(d) : d)) }));
}

function version(doc: StudioDocument): Version {
  return { ...edits(doc), data: doc.data, protection: doc.protection };
}

function matches(doc: StudioDocument, check: Version | null) {
  return (
    !!check &&
    doc.data === check.data &&
    doc.protection === check.protection &&
    doc.state.pages === check.pages &&
    doc.state.annotations === check.annotations &&
    doc.state.measurements === check.measurements &&
    doc.state.guides === check.guides &&
    doc.state.scale === check.scale
  );
}

function dirty(doc: StudioDocument): StudioDocument {
  return { ...doc, state: { ...doc.state, isDirty: !matches(doc, doc.saved) } };
}

function edits(doc: StudioDocument): Edits {
  const { pages, annotations, measurements, guides, scale } = doc.state;
  return { pages, annotations, measurements, guides, scale };
}

function revision(doc: StudioDocument): Revision {
  return { ...edits(doc), data: doc.data };
}

async function loadBacking(data: Uint8Array): Promise<Backing> {
  const lease = acquireDocument(data);
  try {
    const loaded = await lease.ready;
    return { data, loaded, release: lease.release, pageSizes: loaded.geometry.map((g) => g.view) };
  } catch (error) {
    lease.release();
    throw error;
  }
}

function applyEdits(doc: StudioDocument, next: Edits): StudioDocument {
  const selected = doc.selectedAnnotationId;
  return dirty({
    ...doc,
    state: { ...doc.state, ...next },
    selectedAnnotationId: next.annotations.some((a) => a.id === selected) ? selected : null,
  });
}

function commit(change: (doc: StudioDocument) => Edits | null) {
  const doc = active();
  if (!doc) return;
  const next = change(doc);
  if (!next) return;
  update(doc.state.id, (d) => applyEdits({ ...d, past: [...d.past, revision(d)], future: [] }, next));
}

async function travel(direction: 'past' | 'future') {
  const doc = active();
  const next = doc?.[direction].at(-1);
  if (!doc || !next) return;
  const opposite = direction === 'past' ? 'future' : 'past';
  // Only keep bytes in history. Crossing an OCR/compression entry reloads
  // its source on demand, so a tab never retains a stack of inactive workers.
  try {
    const replacement = next.data === doc.data ? null : await loadBacking(next.data);
    const current = useStudioStore.getState().documents.find((d) => d.state.id === doc.state.id);
    if (!current || current[direction] !== doc[direction]) {
      replacement?.release();
      return;
    }
    update(doc.state.id, (d) =>
      applyEdits(
        {
          ...d,
          ...replacement,
          state: {
            ...d.state,
            totalPages: next.pages.length,
            activePage: Math.min(d.state.activePage, next.pages.length),
          },
          [direction]: d[direction].slice(0, -1),
          [opposite]: [...d[opposite], revision(d)],
        },
        {
          pages: next.pages,
          annotations: next.annotations,
          measurements: next.measurements,
          guides: next.guides,
          scale: next.scale,
        },
      ),
    );
    if (replacement) doc.release();
  } catch (error) {
    report(error);
  }
}

/** Sider identificeres ved pageNumber (position i den indlæste fil); rækkefølgen er arrayets rækkefølge. */
export function hasPage(doc: StudioDocument, pageNumber: number): boolean {
  return doc.state.pages.some((p) => p.pageNumber === pageNumber);
}

function changePages(numbers: readonly number[], fn: (p: PdfPageInfo) => PdfPageInfo) {
  const set = new Set(numbers);
  commit((d) =>
    d.state.pages.some((p) => set.has(p.pageNumber))
      ? { ...edits(d), pages: d.state.pages.map((p) => (set.has(p.pageNumber) ? fn(p) : p)) }
      : null,
  );
}

function changePage(n: number, fn: (p: PdfPageInfo) => PdfPageInfo) {
  changePages([n], fn);
}

/** Flytter siderne (i deres nuværende indbyrdes rækkefølge) til indsætningspunktet `toIndex` (0…antal). */
function movePages(numbers: readonly number[], toIndex: number) {
  const set = new Set(numbers);
  commit((d) => {
    const pages = d.state.pages;
    const moving = pages.filter((p) => set.has(p.pageNumber));
    if (moving.length === 0) return null;
    const before = pages.slice(0, Math.max(0, Math.min(pages.length, toIndex))).filter((p) => !set.has(p.pageNumber)).length;
    const rest = pages.filter((p) => !set.has(p.pageNumber));
    const next = [...rest.slice(0, before), ...moving, ...rest.slice(before)];
    return next.every((p, i) => p === pages[i]) ? null : { ...edits(d), pages: next };
  });
}

/** Indsætter alle sider fra en anden PDF ved `atIndex`. Basisfilen udvides; eksisterende sider beholder deres identitet. */
async function insertPdf(file: { fileName: string; data: Uint8Array }, atIndex: number) {
  await withActive(async (doc) => {
    const base = await PDFDocument.load(doc.data, { updateMetadata: false });
    let extra: PDFDocument;
    try {
      extra = await PDFDocument.load(file.data, { updateMetadata: false });
    } catch {
      throw new Error(`"${file.fileName}" kunne ikke læses (er den adgangskodebeskyttet?).`);
    }
    const oldCount = base.getPageCount();
    for (const page of await base.copyPages(extra, extra.getPageIndices())) base.addPage(page);
    const data = await base.save({ useObjectStreams: true });
    const backing = await loadBacking(data);
    const current = useStudioStore.getState().documents.find((d) => d.state.id === doc.state.id);
    if (!current || !matches(current, version(doc))) {
      backing.release();
      if (current) notify('info', 'Dokumentet blev ændret undervejs. Prøv at indsætte igen.');
      return false;
    }
    const added = backing.loaded.pages.slice(oldCount);
    update(doc.state.id, (d) => {
      const index = Math.max(0, Math.min(d.state.pages.length, atIndex));
      return applyEdits(
        {
          ...d,
          ...backing,
          past: [...d.past, revision(d)],
          future: [],
          state: { ...d.state, totalPages: backing.loaded.pages.length },
        },
        { ...edits(d), pages: [...d.state.pages.slice(0, index), ...added, ...d.state.pages.slice(index)] },
      );
    });
    doc.release();
    notify('success', `${added.length} side${added.length === 1 ? '' : 'r'} indsat fra ${file.fileName}`);
    return true;
  });
}

function dismissToast(id: string) {
  useStudioStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}
function notify(tone: ToastTone, message: string) {
  const id = crypto.randomUUID();
  useStudioStore.setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, tone, message }] }));
  window.setTimeout(() => dismissToast(id), tone === 'error' ? 7000 : 4000);
}
function report(error: unknown) {
  notify('error', error instanceof Error ? error.message : 'PDF-operationen mislykkedes.');
}

async function makeDocument(file: OpenedPdfFile, isDirty: boolean): Promise<StudioDocument> {
  const base = await loadBacking(file.data);
  const loaded = base.loaded;
  const doc: StudioDocument = {
    ...base,
    state: {
      id: crypto.randomUUID(),
      fileName: file.fileName,
      filePath: file.filePath,
      totalPages: loaded.pages.length,
      pages: loaded.pages,
      annotations: [],
      measurements: [],
      guides: [],
      scale: PAPER_SCALE,
      activePage: 1,
      zoom: 1,
      isDirty,
    },
    selectedAnnotationId: null,
    past: [],
    future: [],
    saved: null,
    protection: null,
  };
  if (!isDirty) doc.saved = version(doc);
  return doc;
}

async function addDocument(file: OpenedPdfFile, isDirty = false) {
  const doc = await makeDocument(file, isDirty);
  useStudioStore.setState((s) => ({ documents: [...s.documents, doc], activeDocumentId: doc.state.id }));
}

async function openFromDialog() {
  try {
    const result = await getPdfApi().openFileDialog();
    if (result.status === 'opened') await addDocument(result.file);
    else if (result.status === 'error') notify('error', result.message);
  } catch (e) {
    report(e);
  }
}
async function openDroppedFiles(files: readonly File[]) {
  const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  if (!pdfs.length) notify('error', 'Slip en eller flere PDF-filer her.');
  for (const f of pdfs) {
    try {
      if (f.size > MAX_PDF_FILE_SIZE_BYTES) throw new Error(f.name + ' er større end 1 GB.');
      await addDocument({
        fileName: f.name,
        filePath: null,
        sizeBytes: f.size,
        data: new Uint8Array(await f.arrayBuffer()),
      });
    } catch (e) {
      report(e);
    }
  }
}

function closeDocument(id: string) {
  const doc = useStudioStore.getState().documents.find((d) => d.state.id === id);
  doc?.release();
  useStudioStore.setState((s) => {
    const documents = s.documents.filter((d) => d.state.id !== id);
    return {
      documents,
      activeDocumentId: s.activeDocumentId === id ? (documents.at(-1)?.state.id ?? null) : s.activeDocumentId,
    };
  });
}

// Serialize writes and base-file replacements per tab. Edits and navigation remain available.
const busy = new Set<string>();
async function withActive(work: (doc: StudioDocument) => Promise<boolean>): Promise<boolean> {
  const doc = active();
  if (!doc) return false;
  const id = doc.state.id;
  if (busy.has(id)) {
    notify('info', 'Vent på den igangværende filoperation.');
    return false;
  }
  busy.add(id);
  try {
    return await work(doc);
  } catch (e) {
    report(e);
    return false;
  } finally {
    busy.delete(id);
  }
}
function source(doc: StudioDocument, data: Uint8Array): PdfSource {
  return { kind: 'buffer', fileName: doc.state.fileName, data };
}
function output(result: PdfOperationResult) {
  if (result.status === 'error') throw new Error(result.message);
  return result.data;
}

interface ProtectedCopy {
  version: Version;
  data: Uint8Array;
}
const encrypted = new WeakMap<ProtectOptions, ProtectedCopy>();

async function save(forceDialog: boolean) {
  await withActive(async (doc) => {
    const api = getPdfApi();
    const snapshot = version(doc);
    const cached = doc.protection && encrypted.get(doc.protection);
    let data: Uint8Array;
    if (cached && matches(doc, cached.version)) data = cached.data;
    else {
      data = await exportDocument(doc.data, doc.state);
      if (doc.protection) {
        data = output(await api.encryptPdf({ source: source(doc, data), ...doc.protection }));
        encrypted.set(doc.protection, { version: snapshot, data });
      }
    }
    const result =
      !forceDialog && doc.state.filePath !== null
        ? await api.saveFile({ filePath: doc.state.filePath, data })
        : await api.saveFileDialog({ defaultFileName: doc.state.fileName, data });
    if (result.status === 'error') throw new Error(result.message);
    if (result.status === 'canceled') return false;
    update(doc.state.id, (d) =>
      dirty({
        ...d,
        saved: snapshot,
        state: { ...d.state, fileName: result.fileName, filePath: result.filePath },
      }),
    );
    notify('success', 'Gemt som ' + result.fileName);
    return true;
  });
}

async function mergeFiles() {
  try {
    const api = getPdfApi();
    const picked = await api.openMultipleFilesDialog();
    if (picked.status === 'canceled') return;
    if (picked.status === 'error') throw new Error(picked.message);
    picked.rejected.forEach((r) => notify('error', r.message));
    if (picked.files.length < 2) {
      notify('info', 'Vælg mindst to PDF-filer for at kombinere.');
      return;
    }
    const sources: PdfSource[] = picked.files.map((f) =>
      f.filePath
        ? { kind: 'path', filePath: f.filePath }
        : { kind: 'buffer', fileName: f.fileName, data: f.data },
    );
    const data = output(await api.mergePdfs({ sources }));
    await addDocument({ filePath: null, fileName: 'Kombineret.pdf', data, sizeBytes: data.byteLength }, true);
  } catch (e) {
    report(e);
  }
}

async function createBlank(size: PaperSize, orientation: Orientation, pages: number): Promise<void> {
  try {
    const data = await createBlankPdf(size, orientation, pages);
    await addDocument({ filePath: null, fileName: 'Nyt dokument.pdf', data, sizeBytes: data.byteLength }, true);
  } catch (e) {
    report(e);
  }
}

async function convertImages(files: readonly File[], mode: ImagePageMode): Promise<void> {
  try {
    const data = await imagesToPdf(files, mode);
    const first = files[0]?.name.replace(/\.[^.]+$/, '') ?? 'Billeder';
    const fileName = files.length === 1 ? `${first}.pdf` : 'Billeder.pdf';
    await addDocument({ filePath: null, fileName, data, sizeBytes: data.byteLength }, true);
    notify('success', `${files.length} billede${files.length === 1 ? '' : 'r'} konverteret til PDF`);
  } catch (e) {
    report(e);
  }
}

async function convertOffice(): Promise<void> {
  try {
    const result = await getPdfApi().convertToPdfDialog();
    if (result.status === 'canceled') return;
    if (result.status === 'error') throw new Error(result.message);
    result.rejected.forEach((r) => notify('error', r.message));
    for (const file of result.files) await addDocument(file, true);
  } catch (e) {
    report(e);
  }
}

/** Fletter de valgte filer i præcis den givne rækkefølge og åbner resultatet i en ny fane. */
async function mergeOrdered(files: readonly OpenedPdfFile[]): Promise<void> {
  try {
    if (files.length < 2) {
      notify('info', 'Vælg mindst to PDF-filer for at kombinere.');
      return;
    }
    const sources: PdfSource[] = files.map((f) =>
      f.filePath ? { kind: 'path', filePath: f.filePath } : { kind: 'buffer', fileName: f.fileName, data: f.data },
    );
    const data = output(await getPdfApi().mergePdfs({ sources }));
    await addDocument({ filePath: null, fileName: 'Kombineret.pdf', data, sizeBytes: data.byteLength }, true);
  } catch (e) {
    report(e);
  }
}

// A processor may change page count, geometry and text. Start a new edit baseline
// only after validating the result and checking that the submitted revision still exists.
async function processActive(run: (s: PdfSource) => Promise<PdfOperationResult>) {
  await withActive(async (doc) => {
    const data = output(await run(source(doc, await exportDocument(doc.data, doc.state))));
    const replacement = await makeDocument(
      { filePath: doc.state.filePath, fileName: doc.state.fileName, data, sizeBytes: data.byteLength },
      true,
    );
    const current = useStudioStore.getState().documents.find((d) => d.state.id === doc.state.id);
    if (!current || !matches(current, version(doc))) {
      replacement.release();
      if (current)
        notify(
          'info',
          'Dokumentet blev ændret under behandlingen. Dine ændringer er bevaret. Kør opgaven igen.',
        );
      return false;
    }
    const position = doc.state.pages.findIndex((p) => p.pageNumber === current.state.activePage);
    const visibleBefore = doc.state.pages.slice(0, position + 1).filter((p) => !p.isDeleted).length;
    update(doc.state.id, (d) => ({
      ...replacement,
      past: [...d.past, revision(d)],
      saved: d.saved,
      protection: d.protection,
      state: {
        ...replacement.state,
        id: d.state.id,
        zoom: d.state.zoom,
        // Målinger er brændt ind i den nye fil. Målestok og hjælpelinjer følger med.
        scale: d.state.scale,
        guides: replacement.state.totalPages === d.state.totalPages ? d.state.guides : [],
        activePage: Math.max(1, Math.min(visibleBefore, replacement.state.totalPages)),
      },
    }));
    doc.release();
    return true;
  });
}

async function protectActive(options: ProtectOptions) {
  return withActive(async (doc) => {
    const data = output(
      await getPdfApi().encryptPdf({
        source: source(doc, await exportDocument(doc.data, doc.state)),
        ...options,
      }),
    );
    const protection = { ...options, permissions: { ...options.permissions } };
    encrypted.set(protection, { data, version: { ...version(doc), protection } });
    update(doc.state.id, (d) =>
      dirty({
        ...d,
        protection,
        state: {
          ...d.state,
          filePath: null,
          fileName: d.protection
            ? d.state.fileName
            : d.state.fileName.replace(/\.pdf$/i, '') + '-beskyttet.pdf',
        },
      }),
    );
    return true;
  });
}

function setZoom(value: number) {
  const doc = active();
  if (!doc || !Number.isFinite(value)) return;
  const zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(value * 100) / 100));
  if (zoom !== doc.state.zoom) update(doc.state.id, (d) => ({ ...d, state: { ...d.state, zoom } }));
}
function setActivePage(value: number) {
  const doc = active();
  if (!doc || !Number.isFinite(value)) return;
  const wanted = Math.round(value);
  const activePage = hasPage(doc, wanted) ? wanted : (doc.state.pages[0]?.pageNumber ?? 1);
  if (activePage !== doc.state.activePage)
    update(doc.state.id, (d) => ({ ...d, state: { ...d.state, activePage } }));
}
function selectAnnotation(id: string | null) {
  const doc = active();
  if (doc && doc.selectedAnnotationId !== id) update(doc.state.id, (d) => ({ ...d, selectedAnnotationId: id }));
}

const actions = {
  openFromDialog,
  openDroppedFiles,
  closeDocument,
  save,
  mergeFiles,
  protectActive,
  notify,
  dismissToast,
  setZoom,
  setActivePage,
  selectAnnotation,
  setActiveDocumentId(id: string | null) {
    useStudioStore.setState({ activeDocumentId: id, selectedMeasurementId: null, pendingCalibration: null });
  },
  setActiveTool(tool: ToolType) {
    useStudioStore.setState({ activeTool: tool, measureTool: null, pendingCalibration: null });
  },
  setMeasureTool(tool: MeasureTool | null) {
    selectAnnotation(null);
    useStudioStore.setState({
      measureTool: tool,
      activeTool: 'select',
      pendingCalibration: null,
      selectedMeasurementId: null,
    });
  },
  setSnapEnabled(snapEnabled: boolean) {
    useStudioStore.setState({ snapEnabled });
  },
  toggleGrid() {
    useStudioStore.setState((s) => ({ showGrid: !s.showGrid }));
  },
  toggleRulers() {
    useStudioStore.setState((s) => ({ showRulers: !s.showRulers }));
  },
  selectMeasurement(id: string | null) {
    useStudioStore.setState({ selectedMeasurementId: id });
  },
  addMeasurement(m: PdfMeasurement) {
    const minimum = m.kind === 'area' ? 3 : 2;
    commit((d) =>
      hasPage(d, m.pageNumber) && m.points.length >= minimum
        ? { ...edits(d), measurements: [...d.state.measurements, m] }
        : null,
    );
  },
  removeMeasurement(id: string) {
    commit((d) =>
      d.state.measurements.some((m) => m.id === id)
        ? { ...edits(d), measurements: d.state.measurements.filter((m) => m.id !== id) }
        : null,
    );
    if (useStudioStore.getState().selectedMeasurementId === id) useStudioStore.setState({ selectedMeasurementId: null });
  },
  clearMeasurements() {
    commit((d) => (d.state.measurements.length ? { ...edits(d), measurements: [] } : null));
    useStudioStore.setState({ selectedMeasurementId: null });
  },
  addGuide(guide: Omit<PdfGuide, 'id'>) {
    commit((d) =>
      hasPage(d, guide.pageNumber) && Number.isFinite(guide.position)
        ? { ...edits(d), guides: [...d.state.guides, { ...guide, id: crypto.randomUUID() }] }
        : null,
    );
  },
  moveGuide(id: string, position: number) {
    commit((d) =>
      d.state.guides.some((g) => g.id === id && g.position !== position) && Number.isFinite(position)
        ? { ...edits(d), guides: d.state.guides.map((g) => (g.id === id ? { ...g, position } : g)) }
        : null,
    );
  },
  removeGuide(id: string) {
    commit((d) =>
      d.state.guides.some((g) => g.id === id) ? { ...edits(d), guides: d.state.guides.filter((g) => g.id !== id) } : null,
    );
  },
  clearGuides() {
    commit((d) => (d.state.guides.length ? { ...edits(d), guides: [] } : null));
  },
  setScale(scale: DrawingScale) {
    if (!(scale.mmPerPoint > 0) || !Number.isFinite(scale.mmPerPoint)) return;
    commit((d) =>
      d.state.scale.mmPerPoint === scale.mmPerPoint && d.state.scale.unit === scale.unit && d.state.scale.label === scale.label
        ? null
        : { ...edits(d), scale },
    );
  },
  requestCalibration(lengthPt: number) {
    useStudioStore.setState({ pendingCalibration: lengthPt > 0 ? { lengthPt } : null });
  },
  cancelCalibration() {
    useStudioStore.setState({ pendingCalibration: null });
  },
  stepZoom(direction: 1 | -1) {
    const zoom = active()?.state.zoom;
    if (zoom === undefined) return;
    const next =
      direction === 1
        ? ZOOM_STEPS.find((z) => z > zoom + 0.001)
        : [...ZOOM_STEPS].reverse().find((z) => z < zoom - 0.001);
    setZoom(next ?? zoom);
  },
  rotatePage(n: number) {
    changePage(n, (p) => ({ ...p, rotation: rotationOf(p.rotation + 90) }));
  },
  togglePageDeleted(n: number) {
    changePage(n, (p) => ({ ...p, isDeleted: !p.isDeleted }));
  },
  rotatePages(numbers: readonly number[]) {
    changePages(numbers, (p) => ({ ...p, rotation: rotationOf(p.rotation + 90) }));
  },
  /** Er alle valgte sider markeret til sletning, gendannes de; ellers markeres alle. */
  togglePagesDeleted(numbers: readonly number[]) {
    const doc = active();
    if (!doc) return;
    const set = new Set(numbers);
    const all = doc.state.pages.filter((p) => set.has(p.pageNumber)).every((p) => p.isDeleted);
    changePages(numbers, (p) => ({ ...p, isDeleted: !all }));
  },
  movePages,
  insertPdf,
  mergeOrdered,
  createBlank,
  convertImages,
  convertOffice,
  compressActive(level: CompressionLevel) {
    return processActive((source) => getPdfApi().compressPdf({ source, level }));
  },
  runOcrOnActive(languages: readonly string[], deskew: boolean) {
    return processActive((source) =>
      getPdfApi().runOcr({
        source,
        languages: [...(languages.length ? languages : DEFAULT_OCR_LANGUAGES)],
        deskew,
      }),
    );
  },
  addAnnotation(a: PdfAnnotation) {
    commit((d) =>
      hasPage(d, a.pageNumber) && !d.state.annotations.some((x) => x.id === a.id)
        ? { ...edits(d), annotations: [...d.state.annotations, a] }
        : null,
    );
  },
  updateAnnotation(id: string, patch: Partial<Omit<PdfAnnotation, 'id'>>) {
    commit((d) =>
      d.state.annotations.some((a) => a.id === id)
        ? { ...edits(d), annotations: d.state.annotations.map((a) => (a.id === id ? { ...a, ...patch } : a)) }
        : null,
    );
  },
  removeAnnotation(id: string) {
    commit((d) =>
      d.state.annotations.some((a) => a.id === id)
        ? { ...edits(d), annotations: d.state.annotations.filter((a) => a.id !== id) }
        : null,
    );
  },
  undo() {
    return travel('past');
  },
  redo() {
    return travel('future');
  },
};

export const useStudioStore = create<SessionData & typeof actions>(() => ({
  documents: [],
  activeDocumentId: null,
  activeTool: 'select',
  measureTool: null,
  selectedMeasurementId: null,
  pendingCalibration: null,
  snapEnabled: true,
  showGrid: false,
  showRulers: false,
  capabilities: null,
  tasks: [],
  toasts: [],
  ...actions,
}));

function connect() {
  let alive = true;
  const api = getPdfApi();
  void api
    .getCapabilities()
    .then((capabilities) => {
      if (alive) useStudioStore.setState({ capabilities });
    })
    .catch(report);
  const unsubscribe = api.onProgress((event) => {
    useStudioStore.setState((s) => ({ tasks: [...s.tasks.filter((t) => t.taskId !== event.taskId), event] }));
    if (event.stage === 'done' || event.stage === 'failed')
      window.setTimeout(() => {
        useStudioStore.setState((s) => ({ tasks: s.tasks.filter((t) => t !== event) }));
      }, 2500);
  });
  return () => {
    alive = false;
    unsubscribe();
  };
}
export function useStudioSession() {
  const state = useStudioStore();
  useEffect(connect, []);
  const doc = state.documents.find((d) => d.state.id === state.activeDocumentId) ?? null;
  return {
    ...state,
    activeDocument: doc,
    selectedAnnotationId: doc?.selectedAnnotationId ?? null,
    canUndo: !!doc?.past.length,
    canRedo: !!doc?.future.length,
  };
}
export type StudioSession = ReturnType<typeof useStudioSession>;
