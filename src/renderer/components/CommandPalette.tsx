import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from './Icon';
import { cx } from './studio-catalog';

export interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  icon: IconName;
  keywords: readonly string[];
  enabled: boolean;
  /** Forklaring, når kommandoen er deaktiveret. */
  reason: string | null;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  commands: readonly PaletteCommand[];
  onClose: () => void;
}

function normalize(value: string): string {
  return value.toLocaleLowerCase('da').normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

function matches(command: PaletteCommand, query: string): boolean {
  if (query.length === 0) return true;
  const haystack = normalize([command.label, command.group, ...command.keywords].join(' '));
  return normalize(query)
    .split(/\s+/)
    .filter((term) => term.length > 0)
    .every((term) => haystack.includes(term));
}

/** Ctrl+K / ⌘K-kommandopalet til alle værktøjer og filhandlinger. */
export function CommandPalette({ open, commands, onClose }: CommandPaletteProps): React.JSX.Element | null {
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const results = useMemo(() => {
    const filtered = commands.filter((command) => matches(command, query));
    // Tilgængelige kommandoer først, ellers bevares katalogets rækkefølge.
    return [...filtered.filter((command) => command.enabled), ...filtered.filter((command) => !command.enabled)];
  }, [commands, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setHighlight(0);
    const id = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  useEffect(() => {
    setHighlight(0);
  }, [query]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${highlight}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [highlight]);

  if (!open) return null;

  const runCommand = (command: PaletteCommand | undefined): void => {
    if (command === undefined || !command.enabled) return;
    onClose();
    command.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/40 px-4 pt-[12vh] backdrop-blur-sm"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Kommandopalet"
        className="w-full max-w-xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 dark:border-slate-800">
          <Icon name="search" className="text-slate-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setHighlight((index) => Math.min(results.length - 1, index + 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setHighlight((index) => Math.max(0, index - 1));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                runCommand(results[highlight]);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
              }
            }}
            placeholder="Søg efter værktøj eller handling…"
            aria-label="Søg"
            aria-controls="command-palette-results"
            className="h-12 flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
          <kbd className="rounded border border-slate-200 px-1.5 text-[11px] text-slate-400 dark:border-slate-700">Esc</kbd>
        </div>

        <ul id="command-palette-results" ref={listRef} role="listbox" className="max-h-96 overflow-y-auto p-1.5">
          {results.length === 0 && (
            <li className="px-3 py-8 text-center text-sm text-slate-400">Ingen værktøjer matcher “{query}”.</li>
          )}
          {results.map((command, index) => (
            <li key={command.id} role="option" aria-selected={index === highlight} aria-disabled={!command.enabled}>
              <button
                type="button"
                data-index={index}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => runCommand(command)}
                title={command.reason ?? undefined}
                className={cx(
                  'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm',
                  index === highlight && 'bg-slate-100 dark:bg-slate-800',
                  command.enabled ? 'text-slate-800 dark:text-slate-100' : 'cursor-not-allowed text-slate-400 dark:text-slate-500',
                )}
              >
                <Icon name={command.icon} size={16} className="shrink-0 text-slate-500 dark:text-slate-400" />
                <span className="flex-1 truncate">
                  {command.label}
                  {!command.enabled && command.reason !== null && (
                    <span className="ml-2 text-xs text-slate-400 dark:text-slate-500">— {command.reason}</span>
                  )}
                </span>
                <span className="shrink-0 text-xs text-slate-400">{command.shortcut ?? command.group}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
