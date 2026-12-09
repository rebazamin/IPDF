/**
 * Dialog til målestok-kalibrering: brugeren har målt en linje på tegningen og
 * angiver her, hvor lang den er i virkeligheden.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { LengthUnit } from '../../shared/types';
import { calibratedScale, formatLength, PAPER_MM_PER_POINT } from '../engines/measure';
import { useStudioStore } from '../store/session';

const UNIT_MM: Readonly<Record<LengthUnit, number>> = { mm: 1, cm: 10, m: 1000 };

export function CalibrationDialog(): React.JSX.Element | null {
  const pending = useStudioStore((s) => s.pendingCalibration);
  const doc = useStudioStore((s) => s.documents.find((d) => d.state.id === s.activeDocumentId) ?? null);
  const store = useStudioStore.getState;
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState<LengthUnit>('m');
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (pending === null) return;
    setValue('');
    setError(null);
    setUnit(doc?.state.scale.unit === 'mm' && doc.state.scale.label === '1:1' ? 'm' : (doc?.state.scale.unit ?? 'm'));
    const id = window.requestAnimationFrame(() => input.current?.focus());
    return () => window.cancelAnimationFrame(id);
    // Nulstil kun, når en ny kalibrering starter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  if (pending === null || doc === null) return null;

  const paperMm = pending.lengthPt * PAPER_MM_PER_POINT;
  const current = pending.lengthPt * doc.state.scale.mmPerPoint;

  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const real = Number.parseFloat(value.replace(/\s/g, '').replace(',', '.'));
    if (!Number.isFinite(real) || real <= 0) {
      setError('Skriv en længde større end 0.');
      return;
    }
    try {
      const scale = calibratedScale(pending.lengthPt, real * UNIT_MM[unit], unit);
      store().setScale(scale);
      store().cancelCalibration();
      store().setMeasureTool(null);
      store().notify('success', `Målestok sat: ${scale.label}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ugyldig længde.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 backdrop-blur-sm"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') store().cancelCalibration();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="calibrate-title"
        onSubmit={submit}
        className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <h2 id="calibrate-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Kalibrér målestok
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Linjen er {formatLength(paperMm, 'mm')} på papiret ({formatLength(current, doc.state.scale.unit)} med nuværende
          målestok {doc.state.scale.label}). Hvor lang er den i virkeligheden?
        </p>
        <div className="mt-4 flex gap-2">
          <input
            ref={input}
            aria-label="Virkelig længde"
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="fx 5,40"
            className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <select
            aria-label="Enhed for virkelig længde"
            value={unit}
            onChange={(e) => setUnit(e.target.value as LengthUnit)}
            className="rounded-lg border border-slate-200 bg-white px-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            <option value="mm">mm</option>
            <option value="cm">cm</option>
            <option value="m">m</option>
          </select>
        </div>
        {error !== null && (
          <p role="alert" className="mt-2 text-sm text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => store().cancelCalibration()}
            className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Annullér
          </button>
          <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500">
            Sæt målestok
          </button>
        </div>
      </form>
    </div>
  );
}
