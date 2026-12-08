import { useEffect, useRef, useState, type FormEvent } from 'react';
import { DEFAULT_PERMISSIONS, type PdfPermissions } from '../../shared/types';
import { Icon } from './Icon';
import type { ProtectOptions } from './useStudioSession';

interface ProtectDialogProps {
  open: boolean;
  fileName: string;
  onCancel: () => void;
  onSubmit: (options: ProtectOptions) => Promise<boolean>;
}

const PERMISSION_LABELS: ReadonlyArray<{ key: keyof PdfPermissions; label: string }> = [
  { key: 'printing', label: 'Tillad udskrivning' },
  { key: 'copying', label: 'Tillad kopiering af tekst' },
  { key: 'annotating', label: 'Tillad kommentarer' },
  { key: 'fillingForms', label: 'Tillad udfyldning af formularer' },
  { key: 'modifying', label: 'Tillad ændringer af dokumentet' },
];

const inputClass =
  'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

/** Dialog til "Beskyt en PDF" (AES-256 via QPDF i desktop-appen). */
export function ProtectDialog({ open, fileName, onCancel, onSubmit }: ProtectDialogProps): React.JSX.Element | null {
  const [userPassword, setUserPassword] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [permissions, setPermissions] = useState<PdfPermissions>({ ...DEFAULT_PERMISSIONS });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setUserPassword('');
    setOwnerPassword('');
    setConfirmPassword('');
    setPermissions({ ...DEFAULT_PERMISSIONS });
    setError(null);
    setBusy(false);
    const id = window.requestAnimationFrame(() => firstFieldRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (ownerPassword.length < 4) {
      setError('Ejer-adgangskoden skal være på mindst 4 tegn.');
      return;
    }
    if (ownerPassword !== confirmPassword) {
      setError('Ejer-adgangskoderne er ikke ens.');
      return;
    }
    if (/[\r\n]/.test(userPassword + ownerPassword)) {
      setError('Adgangskoder må ikke indeholde linjeskift.');
      return;
    }
    setError(null);
    setBusy(true);
    const ok = await onSubmit({ userPassword, ownerPassword, permissions });
    setBusy(false);
    if (ok) onCancel();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 backdrop-blur-sm"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) onCancel();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="protect-title"
        onSubmit={(event) => void handleSubmit(event)}
        className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
            <Icon name="lock" size={16} />
          </span>
          <div>
            <h2 id="protect-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Beskyt en PDF
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{fileName} · AES-256</p>
          </div>
        </div>

        <label className="mt-4 block text-xs font-medium text-slate-600 dark:text-slate-300">
          Adgangskode til at åbne (valgfri)
          <input
            ref={firstFieldRef}
            type="password"
            autoComplete="new-password"
            value={userPassword}
            onChange={(event) => setUserPassword(event.target.value)}
            className={inputClass}
          />
        </label>
        <label className="mt-3 block text-xs font-medium text-slate-600 dark:text-slate-300">
          Ejer-adgangskode (styrer rettigheder)
          <input
            type="password"
            autoComplete="new-password"
            required
            value={ownerPassword}
            onChange={(event) => setOwnerPassword(event.target.value)}
            className={inputClass}
          />
        </label>
        <label className="mt-3 block text-xs font-medium text-slate-600 dark:text-slate-300">
          Gentag ejer-adgangskode
          <input
            type="password"
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            className={inputClass}
          />
        </label>

        <fieldset className="mt-4 space-y-1.5">
          <legend className="mb-1 text-xs font-medium text-slate-600 dark:text-slate-300">Rettigheder</legend>
          {PERMISSION_LABELS.map(({ key, label }) => (
            <label key={key} className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={permissions[key]}
                onChange={(event) => setPermissions((current) => ({ ...current, [key]: event.target.checked }))}
                className="h-4 w-4 rounded accent-indigo-600"
              />
              {label}
            </label>
          ))}
        </fieldset>

        {error !== null && (
          <p role="alert" className="mt-3 text-sm text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Annullér
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {busy ? 'Beskytter…' : 'Beskyt PDF'}
          </button>
        </div>
      </form>
    </div>
  );
}
