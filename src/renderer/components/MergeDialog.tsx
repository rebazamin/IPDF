/**
 * Kombinér filer: vælg flere PDF'er, ret rækkefølgen (træk eller pile) og flet.
 */
import { useEffect, useState, type DragEvent } from 'react';
import { PDFDocument } from 'pdf-lib';
import type { OpenedPdfFile } from '../../shared/types';
import { getPdfApi } from '../platform/pdf-api';
import { Icon } from './Icon';
import { cx } from './studio-catalog';

interface Item {
  id: string;
  file: OpenedPdfFile;
  pages: number | null;
}

interface MergeDialogProps {
  open: boolean;
  onCancel: () => void;
  onMerge: (files: OpenedPdfFile[]) => Promise<void>;
  onError: (message: string) => void;
}

function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

export function MergeDialog({ open, onCancel, onMerge, onError }: MergeDialogProps): React.JSX.Element | null {
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setItems([]);
      setBusy(false);
    }
  }, [open]);

  if (!open) return null;

  const addFiles = async (): Promise<void> => {
    const result = await getPdfApi().openMultipleFilesDialog();
    if (result.status === 'canceled') return;
    if (result.status === 'error') {
      onError(result.message);
      return;
    }
    result.rejected.forEach((r) => onError(r.message));
    const added = result.files.map((file) => ({ id: crypto.randomUUID(), file, pages: null as number | null }));
    setItems((current) => [...current, ...added]);
    for (const item of added) {
      try {
        const doc = await PDFDocument.load(item.file.data, { ignoreEncryption: true, updateMetadata: false });
        const count = doc.getPageCount();
        setItems((current) => current.map((i) => (i.id === item.id ? { ...i, pages: count } : i)));
      } catch {
        // Sidetal er kun information; fletningen rapporterer selv fejl.
      }
    }
  };

  const move = (from: number, to: number): void => {
    setItems((current) => {
      if (to < 0 || to >= current.length || from === to) return current;
      const next = [...current];
      const [item] = next.splice(from, 1);
      if (item) next.splice(to, 0, item);
      return next;
    });
  };

  const onDrop = (event: DragEvent<HTMLLIElement>, index: number): void => {
    event.preventDefault();
    const from = items.findIndex((i) => i.id === dragId);
    if (from >= 0) move(from, index);
    setDragId(null);
  };

  const totalPages = items.reduce((sum, i) => sum + (i.pages ?? 0), 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 backdrop-blur-sm"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && !busy) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="merge-title"
        className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <h2 id="merge-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Kombinér filer
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Tilføj PDF-filer og træk dem i den rækkefølge, de skal flettes i.
        </p>

        <ul className="mt-4 min-h-24 flex-1 space-y-1.5 overflow-y-auto" aria-label="Filer der flettes">
          {items.length === 0 && (
            <li className="rounded-lg border-2 border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-400 dark:border-slate-700">
              Ingen filer valgt endnu.
            </li>
          )}
          {items.map((item, index) => (
            <li
              key={item.id}
              draggable
              onDragStart={() => setDragId(item.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => onDrop(e, index)}
              className={cx(
                'flex cursor-grab items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-2 text-sm dark:border-slate-700',
                dragId === item.id && 'opacity-40',
              )}
            >
              <span className="w-5 text-right text-xs tabular-nums text-slate-400">{index + 1}.</span>
              <Icon name="file" size={16} className="shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-slate-800 dark:text-slate-100">{item.file.fileName}</span>
                <span className="text-xs text-slate-400">
                  {item.pages !== null ? `${item.pages} side${item.pages === 1 ? '' : 'r'} · ` : ''}
                  {formatSize(item.file.sizeBytes)}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Flyt ${item.file.fileName} op`}
                disabled={index === 0}
                onClick={() => move(index, index - 1)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
              >
                <Icon name="chevronLeft" size={14} className="rotate-90" />
              </button>
              <button
                type="button"
                aria-label={`Flyt ${item.file.fileName} ned`}
                disabled={index === items.length - 1}
                onClick={() => move(index, index + 1)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800"
              >
                <Icon name="chevronDown" size={14} />
              </button>
              <button
                type="button"
                aria-label={`Fjern ${item.file.fileName}`}
                onClick={() => setItems((current) => current.filter((i) => i.id !== item.id))}
                className="rounded p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-600 dark:hover:bg-rose-500/20"
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void addFiles()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Icon name="folderOpen" size={15} /> Tilføj filer…
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Annullér
            </button>
            <button
              type="button"
              disabled={busy || items.length < 2}
              onClick={() => {
                setBusy(true);
                void onMerge(items.map((i) => i.file)).finally(() => setBusy(false));
              }}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {busy ? 'Fletter…' : `Flet ${items.length} filer${totalPages > 0 ? ` (${totalPages} sider)` : ''}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
