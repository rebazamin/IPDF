/**
 * Preload (sandboxed). Eksponerer KUN de navngivne metoder i ElectronPdfApi
 * på window.electronAPI – aldrig ipcRenderer selv.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC_CHANNELS,
  type CompressPdfRequest,
  type ElectronPdfApi,
  type EncryptPdfRequest,
  type EngineCapabilities,
  type MergePdfsRequest,
  type OcrRequest,
  type OpenFileResult,
  type OpenFilesResult,
  type PdfOperationResult,
  type ProgressListener,
  type SaveFileDialogRequest,
  type SaveFileRequest,
  type SaveFileResult,
  type TaskProgressEvent,
  type Unsubscribe,
} from '../shared/types';

function isProgressEvent(value: unknown): value is TaskProgressEvent {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['taskId'] === 'string' &&
    typeof record['operation'] === 'string' &&
    typeof record['stage'] === 'string' &&
    typeof record['percent'] === 'number' &&
    typeof record['message'] === 'string'
  );
}

const electronPdfApi: ElectronPdfApi = {
  openFileDialog: (): Promise<OpenFileResult> => ipcRenderer.invoke(IPC_CHANNELS.openFileDialog),

  openMultipleFilesDialog: (): Promise<OpenFilesResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.openMultipleFilesDialog),

  saveFileDialog: (request: SaveFileDialogRequest): Promise<SaveFileResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.saveFileDialog, request),

  saveFile: (request: SaveFileRequest): Promise<SaveFileResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.saveFile, request),

  mergePdfs: (request: MergePdfsRequest): Promise<PdfOperationResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.mergePdfs, request),

  compressPdf: (request: CompressPdfRequest): Promise<PdfOperationResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.compressPdf, request),

  encryptPdf: (request: EncryptPdfRequest): Promise<PdfOperationResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.encryptPdf, request),

  runOcr: (request: OcrRequest): Promise<PdfOperationResult> => ipcRenderer.invoke(IPC_CHANNELS.runOcr, request),

  convertToPdfDialog: (): Promise<OpenFilesResult> => ipcRenderer.invoke(IPC_CHANNELS.convertToPdfDialog),

  getCapabilities: (): Promise<EngineCapabilities> => ipcRenderer.invoke(IPC_CHANNELS.getCapabilities),

  onProgress: (listener: ProgressListener): Unsubscribe => {
    const wrapped = (_event: IpcRendererEvent, payload: unknown): void => {
      if (isProgressEvent(payload)) listener(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.progress, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.progress, wrapped);
    };
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronPdfApi);
