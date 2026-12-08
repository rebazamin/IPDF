/**
 * Indstillinger, der vises nederst i værktøjspanelet for det aktive arbejdsområde
 * (komprimeringsniveau, OCR-sprog og skævhedsretning).
 */
import type { CompressionLevel } from '../../shared/types';
import { cx } from './studio-catalog';

export interface OcrSettings {
  languages: readonly string[];
  deskew: boolean;
}

const COMPRESSION_OPTIONS: ReadonlyArray<{ level: CompressionLevel; label: string; hint: string }> = [
  { level: 'low', label: 'Let', hint: 'Hurtigst, bevarer alt som det er.' },
  { level: 'medium', label: 'Mellem', hint: 'God balance mellem størrelse og kvalitet.' },
  { level: 'high', label: 'Kraftig', hint: 'Mindst fil – billeder kan blive optimeret.' },
];

const OCR_LANGUAGES: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'dan', label: 'Dansk' },
  { code: 'eng', label: 'Engelsk' },
  { code: 'swe', label: 'Svensk' },
  { code: 'deu', label: 'Tysk' },
];

function Section({ title, children }: { title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="border-t border-slate-200 px-3 py-3 dark:border-slate-800">
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{title}</h3>
      {children}
    </div>
  );
}

interface CompressOptionsProps {
  level: CompressionLevel;
  onChange: (level: CompressionLevel) => void;
}

export function CompressOptions({ level, onChange }: CompressOptionsProps): React.JSX.Element {
  const selected = COMPRESSION_OPTIONS.find((option) => option.level === level);
  return (
    <Section title="Komprimeringsniveau">
      <div role="radiogroup" aria-label="Komprimeringsniveau" className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
        {COMPRESSION_OPTIONS.map((option) => (
          <button
            key={option.level}
            type="button"
            role="radio"
            aria-checked={option.level === level}
            onClick={() => onChange(option.level)}
            className={cx(
              'rounded-md py-1 text-xs font-medium transition-colors',
              option.level === level
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{selected?.hint}</p>
    </Section>
  );
}

interface OcrOptionsProps {
  settings: OcrSettings;
  disabled: boolean;
  onChange: (settings: OcrSettings) => void;
}

export function OcrOptions({ settings, disabled, onChange }: OcrOptionsProps): React.JSX.Element {
  const toggleLanguage = (code: string): void => {
    const has = settings.languages.includes(code);
    // Mindst ét sprog skal altid være valgt.
    if (has && settings.languages.length === 1) return;
    onChange({
      ...settings,
      languages: has ? settings.languages.filter((lang) => lang !== code) : [...settings.languages, code],
    });
  };

  return (
    <Section title="OCR-indstillinger">
      <fieldset disabled={disabled} className="disabled:opacity-50">
        <legend className="sr-only">OCR-sprog</legend>
        <div className="flex flex-wrap gap-1.5">
          {OCR_LANGUAGES.map((language) => {
            const active = settings.languages.includes(language.code);
            return (
              <button
                key={language.code}
                type="button"
                aria-pressed={active}
                onClick={() => toggleLanguage(language.code)}
                className={cx(
                  'rounded-full border px-2.5 py-0.5 text-xs transition-colors',
                  active
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                    : 'border-slate-200 text-slate-500 hover:border-slate-300 dark:border-slate-700 dark:text-slate-400',
                )}
              >
                {language.label}
              </button>
            );
          })}
        </div>
        <label className="mt-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            checked={settings.deskew}
            onChange={(event) => onChange({ ...settings, deskew: event.target.checked })}
            className="h-3.5 w-3.5 accent-emerald-600"
          />
          Ret skæve scanninger op
        </label>
      </fieldset>
    </Section>
  );
}
