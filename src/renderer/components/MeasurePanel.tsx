/**
 * Indstillinger og liste for Mål & Præcision (vises i værktøjspanelet):
 * målestok, måleværktøjer, snap, hjælpelinjer og alle målinger i dokumentet.
 */
import type { LengthUnit, PdfMeasurement } from '../../shared/types';
import {
  formatArea,
  measurementLabel,
  measurementValues,
  presetScale,
  SCALE_PRESETS,
  scaleRatio,
} from '../engines/measure';
import { useStudioStore, type MeasureTool } from '../store/session';
import { Icon, type IconName } from './Icon';
import { cx } from './studio-catalog';

const TOOLS: ReadonlyArray<{ tool: Exclude<MeasureTool, 'calibrate'>; label: string; icon: IconName; hint: string }> = [
  { tool: 'distance', label: 'Afstand', icon: 'ruler', hint: 'Klik start- og slutpunkt (eller træk).' },
  { tool: 'perimeter', label: 'Omkreds', icon: 'pen', hint: 'Klik punkter. Dobbeltklik eller Enter afslutter.' },
  { tool: 'area', label: 'Areal', icon: 'pages', hint: 'Klik hjørner. Klik på første punkt, dobbeltklik eller Enter lukker.' },
];

const KIND_LABEL: Readonly<Record<PdfMeasurement['kind'], string>> = {
  distance: 'Afstand',
  perimeter: 'Omkreds',
  area: 'Areal',
};

const UNITS: readonly LengthUnit[] = ['mm', 'cm', 'm'];

function Section({ title, children }: { title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="border-t border-slate-200 px-3 py-3 dark:border-slate-800">
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{title}</h3>
      {children}
    </div>
  );
}

const selectClass =
  'rounded-md border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

export function MeasurePanel(): React.JSX.Element {
  const doc = useStudioStore((s) => s.documents.find((d) => d.state.id === s.activeDocumentId) ?? null);
  const measureTool = useStudioStore((s) => s.measureTool);
  const snapEnabled = useStudioStore((s) => s.snapEnabled);
  const showRulers = useStudioStore((s) => s.showRulers);
  const selectedId = useStudioStore((s) => s.selectedMeasurementId);
  const store = useStudioStore.getState;

  if (doc === null) {
    return (
      <Section title="Mål">
        <p className="text-xs text-slate-500 dark:text-slate-400">Åbn en PDF for at måle.</p>
      </Section>
    );
  }

  const { scale, measurements, guides } = doc.state;
  const ratio = scaleRatio(scale);
  const preset = SCALE_PRESETS.find((r) => Math.abs(r - ratio) < 1e-6 && scale.label === `1:${r}`);
  const activeHint = TOOLS.find((t) => t.tool === measureTool)?.hint;
  const totalArea = measurements
    .filter((m) => m.kind === 'area')
    .reduce((sum, m) => sum + (measurementValues(m, scale).areaMm2 ?? 0), 0);

  return (
    <div className="max-h-[60%] overflow-y-auto">
      <Section title="Målestok">
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Målestok"
            className={cx(selectClass, 'flex-1')}
            value={preset !== undefined ? String(preset) : 'custom'}
            onChange={(e) => {
              if (e.target.value !== 'custom') store().setScale(presetScale(Number(e.target.value), scale.unit));
            }}
          >
            {preset === undefined && <option value="custom">{scale.label}</option>}
            {SCALE_PRESETS.map((r) => (
              <option key={r} value={r}>
                1:{r.toLocaleString('da-DK')}
              </option>
            ))}
          </select>
          <select
            aria-label="Enhed"
            className={selectClass}
            value={scale.unit}
            onChange={(e) => store().setScale({ ...scale, unit: e.target.value as LengthUnit })}
          >
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => store().setMeasureTool(measureTool === 'calibrate' ? null : 'calibrate')}
          className={cx(
            'mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors',
            measureTool === 'calibrate'
              ? 'border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200'
              : 'border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800',
          )}
        >
          <Icon name="ruler" size={14} />
          {measureTool === 'calibrate' ? 'Klik to punkter med kendt afstand…' : 'Kalibrér ud fra kendt længde'}
        </button>
      </Section>

      <Section title="Mål objekter">
        <div className="grid grid-cols-3 gap-1">
          {TOOLS.map((t) => (
            <button
              key={t.tool}
              type="button"
              aria-pressed={measureTool === t.tool}
              onClick={() => store().setMeasureTool(measureTool === t.tool ? null : t.tool)}
              className={cx(
                'flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-xs font-medium transition-colors',
                measureTool === t.tool
                  ? 'border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-200'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800',
              )}
            >
              <Icon name={t.icon} size={16} />
              {t.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          {activeHint ?? 'Vælg et værktøj.'} Esc annullerer, Backspace fjerner sidste punkt.
        </p>
      </Section>

      <Section title="Snap & hjælpelinjer">
        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
          <input
            type="checkbox"
            checked={snapEnabled}
            onChange={(e) => store().setSnapEnabled(e.target.checked)}
            className="h-3.5 w-3.5 accent-indigo-600"
          />
          Snap til punkter, hjælpelinjer og gitter
        </label>
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Shift låser til 45°. Hold Alt for at slå snap fra midlertidigt.</p>
        <div className="mt-2 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
          <span>
            {guides.length} hjælpelinje{guides.length === 1 ? '' : 'r'}
          </span>
          <div className="flex gap-1">
            {!showRulers && (
              <button
                type="button"
                onClick={() => store().toggleRulers()}
                className="rounded px-1.5 py-0.5 text-indigo-600 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-500/10"
              >
                Vis linealer
              </button>
            )}
            <button
              type="button"
              disabled={guides.length === 0}
              onClick={() => store().clearGuides()}
              className="rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"
            >
              Ryd
            </button>
          </div>
        </div>
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
          Træk fra en lineal ind på siden. Træk en linje ud af siden eller dobbeltklik for at slette.
        </p>
      </Section>

      <Section title={`Målinger (${measurements.length})`}>
        {measurements.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">Ingen målinger endnu.</p>
        ) : (
          <>
            <ul className="space-y-1">
              {measurements.map((m) => (
                <li key={m.id}>
                  <div
                    className={cx(
                      'group flex items-center gap-2 rounded-md px-2 py-1 text-xs',
                      m.id === selectedId ? 'bg-rose-50 dark:bg-rose-500/10' : 'hover:bg-slate-100 dark:hover:bg-slate-900',
                    )}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        store().selectMeasurement(m.id);
                        store().setActivePage(m.pageNumber);
                      }}
                    >
                      <span className="block font-medium text-slate-800 dark:text-slate-100">
                        {KIND_LABEL[m.kind]} · s. {m.pageNumber}
                      </span>
                      <span className="block truncate text-slate-500 dark:text-slate-400">{measurementLabel(m, scale)}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Slet ${KIND_LABEL[m.kind].toLowerCase()} på side ${m.pageNumber}`}
                      onClick={() => store().removeMeasurement(m.id)}
                      className="rounded p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-600 dark:hover:bg-rose-500/20"
                    >
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {totalArea > 0 && (
              <p className="mt-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                Samlet areal: {formatArea(totalArea, scale.unit)}
              </p>
            )}
            <button
              type="button"
              onClick={() => store().clearMeasurements()}
              className="mt-2 text-xs text-slate-500 hover:text-rose-600"
            >
              Ryd alle målinger
            </button>
          </>
        )}
        <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">Målinger gemmes med i PDF'en som streger og tekst.</p>
      </Section>
    </div>
  );
}
