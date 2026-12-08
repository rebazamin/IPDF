/**
 * Midlertidig bootstrap-skærm til at teste broen mellem renderer og main.
 * Gemini erstatter denne komponent med det rigtige layout.
 */
import { useEffect, useState } from 'react';
import type { EngineCapabilities, OpenedPdfFile } from '../shared/types';
import { getPdfApi, isElectron } from './platform/pdf-api';

export default function App(): React.JSX.Element {
  const [capabilities, setCapabilities] = useState<EngineCapabilities | null>(null);
  const [file, setFile] = useState<OpenedPdfFile | null>(null);
  const [status, setStatus] = useState<string>('Klar');

  useEffect(() => {
    const api = getPdfApi();
    void api.getCapabilities().then(setCapabilities);
    return api.onProgress((event) => setStatus(`${event.message} (${event.percent} %)`));
  }, []);

  const openPdf = async (): Promise<void> => {
    const result = await getPdfApi().openFileDialog();
    if (result.status === 'opened') {
      setFile(result.file);
      setStatus(`Åbnede ${result.file.fileName}`);
    } else if (result.status === 'error') {
      setStatus(result.message);
    }
  };

  const compressPdf = async (): Promise<void> => {
    if (file === null) return;
    const result = await getPdfApi().compressPdf({
      source: { kind: 'buffer', fileName: file.fileName, data: file.data },
      level: 'medium',
    });
    setStatus(result.message);
  };

  return (
    <main className="flex h-full flex-col items-center justify-center gap-6 text-slate-100">
      <h1 className="text-2xl font-semibold">PDF Editor – backend-test</h1>
      <p className="text-sm text-slate-400">
        Kører i: {isElectron() ? 'Electron (desktop)' : 'Browser-preview'}
        {capabilities !== null &&
          ` · QPDF: ${capabilities.qpdf ? 'ja' : 'nej'} · OCR: ${capabilities.ocr ? 'ja' : 'nej'}`}
      </p>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => void openPdf()}
          className="rounded-md bg-blue-600 px-4 py-2 font-medium hover:bg-blue-500"
        >
          Åbn PDF
        </button>
        <button
          type="button"
          disabled={file === null}
          onClick={() => void compressPdf()}
          className="rounded-md bg-slate-700 px-4 py-2 font-medium hover:bg-slate-600 disabled:opacity-40"
        >
          Test komprimering
        </button>
      </div>
      {file !== null && (
        <p className="text-sm">
          {file.fileName} · {(file.sizeBytes / 1024).toFixed(1)} KB
        </p>
      )}
      <p className="text-xs text-slate-500">{status}</p>
    </main>
  );
}
