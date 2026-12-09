/**
 * Dialoger til "Opret PDF" og "Konvertér til PDF".
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PAPER_SIZES, type ImagePageMode, type Orientation } from '../engines/create';
import { Icon } from './Icon';
import { cx } from './studio-catalog';

const panel = 'w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900';
const field =
  'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const secondary = 'rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800';
const primary = 'rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50';

function Backdrop({ children, onClose }: { children: React.ReactNode; onClose: () => void }): React.JSX.Element {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 backdrop-blur-sm"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onClose();
      }}
    >
      {children}
    </div>
  );
}

export interface NewDocumentOptions {
  sizeId: string;
  orientation: Orientation;
  pages: number;
}

export function NewDocumentDialog({
  open,
  onCancel,
  onCreate,
}: {
  open: boolean;
  onCancel: () => void;
  onCreate: (options: NewDocumentOptions) => Promise<void>;
}): React.JSX.Element | null {
  const [sizeId, setSizeId] = useState('A4');
  const [orientation, setOrientation] = useState<Orientation>('portrait');
  const [pages, setPages] = useState(1);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (!open) return;
    setBusy(false);
    const id = window.requestAnimationFrame(() => first.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  if (!open) return null;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    void onCreate({ sizeId, orientation, pages }).finally(() => setBusy(false));
  };

  return (
    <Backdrop onClose={onCancel}>
      <form role="dialog" aria-modal="true" aria-labelledby="new-title" onSubmit={submit} className={panel}>
        <h2 id="new-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Opret PDF
        </h2>
        <label className="mt-4 block text-xs font-medium text-slate-600 dark:text-slate-300">
          Sidestørrelse
          <select ref={first} aria-label="Sidestørrelse" value={sizeId} onChange={(e) => setSizeId(e.target.value)} className={field}>
            {PAPER_SIZES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="mt-3">
          <legend className="text-xs font-medium text-slate-600 dark:text-slate-300">Retning</legend>
          <div className="mt-1 grid grid-cols-2 gap-2">
            {(['portrait', 'landscape'] as const).map((o) => (
              <button
                key={o}
                type="button"
                aria-pressed={orientation === o}
                onClick={() => setOrientation(o)}
                className={cx(
                  'flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm',
                  orientation === o
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800',
                )}
              >
                <span className={cx('rounded-sm border-2 border-current', o === 'portrait' ? 'h-5 w-3.5' : 'h-3.5 w-5')} />
                {o === 'portrait' ? 'Stående' : 'Liggende'}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="mt-3 block text-xs font-medium text-slate-600 dark:text-slate-300">
          Antal sider
          <input
            aria-label="Antal sider"
            type="number"
            min={1}
            max={500}
            value={pages}
            onChange={(e) => setPages(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
            className={field}
          />
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondary}>
            Annullér
          </button>
          <button type="submit" disabled={busy} className={primary}>
            {busy ? 'Opretter…' : 'Opret'}
          </button>
        </div>
      </form>
    </Backdrop>
  );
}

export function ConvertDialog({
  open,
  officeAvailable,
  officeReason,
  onCancel,
  onImages,
  onOffice,
}: {
  open: boolean;
  officeAvailable: boolean;
  officeReason: string;
  onCancel: () => void;
  onImages: (files: File[], mode: ImagePageMode) => Promise<void>;
  onOffice: () => Promise<void>;
}): React.JSX.Element | null {
  const [mode, setMode] = useState<ImagePageMode>('fit-a4');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) setBusy(false);
  }, [open]);

  if (!open) return null;

  const run = (work: Promise<void>) => {
    setBusy(true);
    void work.finally(() => setBusy(false));
  };

  return (
    <Backdrop onClose={onCancel}>
      <div role="dialog" aria-modal="true" aria-labelledby="convert-title" className={panel}>
        <h2 id="convert-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Konvertér til PDF
        </h2>

        <div className="mt-4 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-100">
            <Icon name="image" size={16} /> Billeder
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">PNG, JPG, WebP, GIF, BMP. Én side pr. billede.</p>
          <div className="mt-2 flex gap-3 text-xs text-slate-700 dark:text-slate-200">
            <label className="flex items-center gap-1.5">
              <input type="radio" name="image-mode" checked={mode === 'fit-a4'} onChange={() => setMode('fit-a4')} className="accent-indigo-600" />
              Tilpas til A4
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" name="image-mode" checked={mode === 'image-size'} onChange={() => setMode('image-size')} className="accent-indigo-600" />
              Billedets størrelse
            </label>
          </div>
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className={cx(primary, 'mt-3 w-full')}>
            Vælg billeder…
          </button>
          <input
            ref={input}
            type="file"
            hidden
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/*"
            aria-label="Billeder til PDF"
            onChange={(e) => {
              const files = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = '';
              if (files.length > 0) run(onImages(files, mode));
            }}
          />
        </div>

        <div className="mt-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-100">
            <Icon name="file" size={16} /> Word, Excel, PowerPoint
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {officeAvailable ? 'DOCX, XLSX, PPTX, ODT, RTF m.fl. – konverteres med LibreOffice.' : officeReason}
          </p>
          <button
            type="button"
            disabled={busy || !officeAvailable}
            title={officeAvailable ? undefined : officeReason}
            onClick={() => run(onOffice())}
            className={cx(primary, 'mt-3 w-full')}
          >
            Vælg dokumenter…
          </button>
        </div>

        <div className="mt-5 flex justify-end">
          <button type="button" onClick={onCancel} className={secondary}>
            {busy ? 'Arbejder…' : 'Luk'}
          </button>
        </div>
      </div>
    </Backdrop>
  );
}
