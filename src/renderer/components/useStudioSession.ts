/**
 * Lokal UI-session for IPDF Studio: åbne dokumenter (faner), aktiv side, zoom,
 * aktivt værktøj, progress og beskeder.
 *
 * Denne hook er bevidst selvstændig, så UI'et kan køres nu. Når Zustand-storen
 * i src/renderer/store er klar, kan hooken erstattes 1:1 af storen – komponenterne
 * får alt via props og kender ikke til hooken.
 *
 * Al fil-I/O går gennem getPdfApi() (aldrig window.electronAPI direkte).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { PDFDocument } from 'pdf-lib';
import {
  DEFAULT_OCR_LANGUAGES,
  type CompressionLevel,
  type EngineCapabilities,
  type OpenedPdfFile,
  type PageRotation,
  type PdfDocumentState,
  type PdfOperationResult,
  type PdfPageInfo,
  type PdfPermissions,
  type TaskProgressEvent,
  type ToolType,
} from '../../shared/types';
import { getPdfApi } from '../platform/pdf-api';

export interface PageSize {
  width: number;
  height: number;
}

export interface StudioDocument {
  state: PdfDocumentState;
  /** Aktuelle bytes (opdateres efter komprimering, OCR, kryptering). */
  data: Uint8Array;
  /** Sidestørrelser i PDF-punkter (urotereret MediaBox). */
  pageSizes: PageSize[];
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

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
}

function normalizeRotation(angle: number): PageRotation {
  const normalized = (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
  return normalized === 90 || normalized === 180 || normalized === 270 ? normalized : 0;
}

async function inspectPdf(data: Uint8Array): Promise<{ pages: PdfPageInfo[]; pageSizes: PageSize[] }> {
  const doc = await PDFDocument.load(data, { ignoreEncryption: true, updateMetadata: false });
  const pages: PdfPageInfo[] = [];
  const pageSizes: PageSize[] = [];
  doc.getPages().forEach((page, index) => {
    const { width, height } = page.getSize();
    pageSizes.push({ width, height });
    pages.push({
      pageNumber: index + 1,
      rotation: normalizeRotation(page.getRotation().angle),
      isDeleted: false,
      cropBox: null,
    });
  });
  return { pages, pageSizes };
}

function baseName(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '');
}

export function useStudioSession() {
  const [documents, setDocuments] = useState<StudioDocument[]>([]);
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<ToolType>('select');
  const [capabilities, setCapabilities] = useState<EngineCapabilities | null>(null);
  const [tasks, setTasks] = useState<TaskProgressEvent[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const documentsRef = useRef<StudioDocument[]>(documents);
  documentsRef.current = documents;
  const activeIdRef = useRef<string | null>(activeDocumentId);
  activeIdRef.current = activeDocumentId;

  const activeDocument = documents.find((doc) => doc.state.id === activeDocumentId) ?? null;

  /* ---------------- Beskeder ---------------- */

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback(
    (tone: ToastTone, message: string) => {
      const id = crypto.randomUUID();
      setToasts((current) => [...current.slice(-3), { id, tone, message }]);
      window.setTimeout(() => dismissToast(id), tone === 'error' ? 7000 : 4000);
    },
    [dismissToast],
  );

  /* ---------------- Capabilities + progress ---------------- */

  useEffect(() => {
    const api = getPdfApi();
    let alive = true;
    void api.getCapabilities().then((result) => {
      if (alive) setCapabilities(result);
    });
    const unsubscribe = api.onProgress((event) => {
      setTasks((current) => [...current.filter((task) => task.taskId !== event.taskId), event]);
      if (event.stage === 'done' || event.stage === 'failed') {
        window.setTimeout(() => {
          setTasks((current) => current.filter((task) => task.taskId !== event.taskId));
        }, 2500);
      }
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  /* ---------------- Dokumenter ---------------- */

  const updateDocument = useCallback((id: string, update: (doc: StudioDocument) => StudioDocument) => {
    setDocuments((current) => current.map((doc) => (doc.state.id === id ? update(doc) : doc)));
  }, []);

  const updateActiveState = useCallback(
    (update: (state: PdfDocumentState) => PdfDocumentState) => {
      const id = activeIdRef.current;
      if (id === null) return;
      updateDocument(id, (doc) => ({ ...doc, state: update(doc.state) }));
    },
    [updateDocument],
  );

  const addDocument = useCallback(
    async (file: OpenedPdfFile, options: { isDirty?: boolean } = {}): Promise<void> => {
      try {
        const { pages, pageSizes } = await inspectPdf(file.data);
        const id = crypto.randomUUID();
        const doc: StudioDocument = {
          data: file.data,
          pageSizes,
          state: {
            id,
            fileName: file.fileName,
            filePath: file.filePath,
            totalPages: pages.length,
            pages,
            annotations: [],
            zoom: 1,
            activePage: 1,
            isDirty: options.isDirty ?? false,
          },
        };
        setDocuments((current) => [...current, doc]);
        setActiveDocumentId(id);
      } catch {
        notify('error', `"${file.fileName}" kunne ikke læses som PDF.`);
      }
    },
    [notify],
  );

  const openFromDialog = useCallback(async (): Promise<void> => {
    const result = await getPdfApi().openFileDialog();
    if (result.status === 'opened') await addDocument(result.file);
    else if (result.status === 'error') notify('error', result.message);
  }, [addDocument, notify]);

  /** Til drag-and-drop på lærredet. */
  const openDroppedFiles = useCallback(
    async (files: readonly File[]): Promise<void> => {
      const pdfs = files.filter((file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name));
      if (pdfs.length === 0) {
        notify('error', 'Slip en eller flere PDF-filer her.');
        return;
      }
      for (const file of pdfs) {
        const data = new Uint8Array(await file.arrayBuffer());
        await addDocument({ filePath: null, fileName: file.name, sizeBytes: data.byteLength, data });
      }
    },
    [addDocument, notify],
  );

  const closeDocument = useCallback((id: string) => {
    const remaining = documentsRef.current.filter((doc) => doc.state.id !== id);
    setDocuments(remaining);
    if (activeIdRef.current === id) {
      setActiveDocumentId(remaining.length > 0 ? (remaining[remaining.length - 1]?.state.id ?? null) : null);
    }
  }, []);

  const save = useCallback(
    async (forceDialog: boolean): Promise<void> => {
      const doc = documentsRef.current.find((entry) => entry.state.id === activeIdRef.current);
      if (doc === undefined) return;
      const api = getPdfApi();
      const result =
        !forceDialog && doc.state.filePath !== null
          ? await api.saveFile({ filePath: doc.state.filePath, data: doc.data })
          : await api.saveFileDialog({ defaultFileName: doc.state.fileName, data: doc.data });

      if (result.status === 'saved') {
        updateDocument(doc.state.id, (entry) => ({
          ...entry,
          state: {
            ...entry.state,
            fileName: result.fileName,
            filePath: result.filePath ?? entry.state.filePath,
            isDirty: false,
          },
        }));
        notify('success', `Gemt som ${result.fileName}`);
      } else if (result.status === 'error') {
        notify('error', result.message);
      }
    },
    [notify, updateDocument],
  );

  /* ---------------- Sider ---------------- */

  const setActivePage = useCallback(
    (pageNumber: number) => {
      updateActiveState((state) => ({
        ...state,
        activePage: Math.min(state.totalPages, Math.max(1, Math.round(pageNumber))),
      }));
    },
    [updateActiveState],
  );

  const setZoom = useCallback(
    (zoom: number) => updateActiveState((state) => ({ ...state, zoom: clampZoom(zoom) })),
    [updateActiveState],
  );

  const stepZoom = useCallback(
    (direction: 1 | -1) => {
      updateActiveState((state) => {
        const next =
          direction > 0
            ? ZOOM_STEPS.find((step) => step > state.zoom + 0.001)
            : [...ZOOM_STEPS].reverse().find((step) => step < state.zoom - 0.001);
        return { ...state, zoom: clampZoom(next ?? state.zoom) };
      });
    },
    [updateActiveState],
  );

  const rotatePage = useCallback(
    (pageNumber: number) => {
      updateActiveState((state) => ({
        ...state,
        isDirty: true,
        pages: state.pages.map((page) =>
          page.pageNumber === pageNumber ? { ...page, rotation: normalizeRotation(page.rotation + 90) } : page,
        ),
      }));
    },
    [updateActiveState],
  );

  const togglePageDeleted = useCallback(
    (pageNumber: number) => {
      updateActiveState((state) => ({
        ...state,
        isDirty: true,
        pages: state.pages.map((page) =>
          page.pageNumber === pageNumber ? { ...page, isDeleted: !page.isDeleted } : page,
        ),
      }));
    },
    [updateActiveState],
  );

  /* ---------------- Tunge operationer ---------------- */

  const applyResultToActive = useCallback(
    (result: PdfOperationResult): boolean => {
      if (result.status === 'error') {
        notify('error', result.message);
        return false;
      }
      const id = activeIdRef.current;
      if (id !== null) {
        updateDocument(id, (doc) => ({ ...doc, data: result.data, state: { ...doc.state, isDirty: true } }));
      }
      // Progress-kortet viser selv resultatbeskeden.
      return true;
    },
    [notify, updateDocument],
  );

  const activeSource = useCallback(() => {
    const doc = documentsRef.current.find((entry) => entry.state.id === activeIdRef.current);
    if (doc === undefined) return null;
    return { kind: 'buffer' as const, fileName: doc.state.fileName, data: doc.data };
  }, []);

  const mergeFiles = useCallback(async (): Promise<void> => {
    const api = getPdfApi();
    const picked = await api.openMultipleFilesDialog();
    if (picked.status === 'canceled') return;
    if (picked.status === 'error') {
      notify('error', picked.message);
      return;
    }
    for (const rejected of picked.rejected) notify('error', rejected.message);
    if (picked.files.length < 2) {
      notify('info', 'Vælg mindst to PDF-filer for at kombinere.');
      return;
    }
    const result = await api.mergePdfs({
      sources: picked.files.map((file) =>
        file.filePath !== null
          ? { kind: 'path' as const, filePath: file.filePath }
          : { kind: 'buffer' as const, fileName: file.fileName, data: file.data },
      ),
    });
    if (result.status === 'error') {
      notify('error', result.message);
      return;
    }
    await addDocument(
      { filePath: null, fileName: 'Kombineret.pdf', sizeBytes: result.outputBytes, data: result.data },
      { isDirty: true },
    );
  }, [addDocument, notify]);

  const compressActive = useCallback(
    async (level: CompressionLevel): Promise<void> => {
      const source = activeSource();
      if (source === null) return;
      applyResultToActive(await getPdfApi().compressPdf({ source, level }));
    },
    [activeSource, applyResultToActive],
  );

  const runOcrOnActive = useCallback(
    async (languages: readonly string[], deskew: boolean): Promise<void> => {
      const source = activeSource();
      if (source === null) return;
      const chosen = languages.length > 0 ? [...languages] : [...DEFAULT_OCR_LANGUAGES];
      applyResultToActive(await getPdfApi().runOcr({ source, languages: chosen, deskew }));
    },
    [activeSource, applyResultToActive],
  );

  const protectActive = useCallback(
    async (options: ProtectOptions): Promise<boolean> => {
      const source = activeSource();
      if (source === null) return false;
      const result = await getPdfApi().encryptPdf({ source, ...options });
      const ok = applyResultToActive(result);
      const id = activeIdRef.current;
      if (ok && id !== null) {
        updateDocument(id, (doc) => ({
          ...doc,
          state: { ...doc.state, fileName: `${baseName(doc.state.fileName)}-beskyttet.pdf`, filePath: null },
        }));
      }
      return ok;
    },
    [activeSource, applyResultToActive, updateDocument],
  );

  return {
    documents,
    activeDocument,
    activeDocumentId,
    setActiveDocumentId,
    activeTool,
    setActiveTool,
    capabilities,
    tasks,
    toasts,
    dismissToast,
    notify,
    openFromDialog,
    openDroppedFiles,
    closeDocument,
    save,
    setActivePage,
    setZoom,
    stepZoom,
    rotatePage,
    togglePageDeleted,
    mergeFiles,
    compressActive,
    runOcrOnActive,
    protectActive,
  };
}

export type StudioSession = ReturnType<typeof useStudioSession>;
