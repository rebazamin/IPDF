import type { ReactNode } from 'react';
import { Icon } from './Icon';
import {
  cx,
  getToolAvailability,
  PRO_TOOLS,
  WORKSPACES,
  type AvailabilityContext,
  type ProTool,
  type WorkspaceId,
} from './studio-catalog';

interface ToolPanelProps {
  workspace: WorkspaceId;
  availability: AvailabilityContext;
  activeToolId: string | null;
  /** Værktøjer der fungerer som til/fra (gitter, linealer) og pt. er slået til. */
  toggledToolIds: readonly string[];
  /** Indstillinger for arbejdsområdet, vist under listen. */
  footer?: ReactNode;
  onRunTool: (tool: ProTool) => void;
  onClose: () => void;
}

/** Udklappeligt panel med værktøjerne i det valgte arbejdsområde. */
export function ToolPanel({
  workspace,
  availability,
  activeToolId,
  toggledToolIds,
  footer,
  onRunTool,
  onClose,
}: ToolPanelProps): React.JSX.Element {
  const meta = WORKSPACES.find((entry) => entry.id === workspace);
  const tools = PRO_TOOLS.filter((entry) => entry.workspace === workspace);

  return (
    <aside
      aria-label={meta?.label ?? 'Værktøjer'}
      className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950"
    >
      <div className="flex h-11 items-center justify-between px-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {meta?.label}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Skjul panel"
          title="Skjul panel"
          className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <Icon name="chevronLeft" size={16} />
        </button>
      </div>

      <ul className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
        {tools.map((tool) => {
          const state = getToolAvailability(tool, availability);
          const toggledOn = toggledToolIds.includes(tool.id);
          const active = tool.id === activeToolId || toggledOn;
          return (
            <li key={tool.id}>
              <button
                type="button"
                disabled={!state.enabled}
                title={state.reason ?? tool.description}
                onClick={() => onRunTool(tool)}
                className={cx(
                  'flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left transition-colors',
                  active
                    ? 'bg-emerald-50 dark:bg-emerald-500/10'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-900',
                  'disabled:cursor-not-allowed disabled:hover:bg-transparent',
                )}
              >
                <span
                  className={cx(
                    'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
                    state.enabled
                      ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      : 'bg-slate-50 text-slate-300 dark:bg-slate-900 dark:text-slate-600',
                    active && 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
                  )}
                >
                  <Icon name={tool.icon} size={16} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span
                      className={cx(
                        'text-sm font-medium',
                        state.enabled ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500',
                      )}
                    >
                      {tool.label}
                    </span>
                    {toggledOn && (
                      <span className="rounded bg-emerald-100 px-1 text-[10px] font-semibold uppercase text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                        Til
                      </span>
                    )}
                    {state.planned && (
                      <span className="rounded bg-slate-100 px-1 text-[10px] font-medium uppercase text-slate-400 dark:bg-slate-800 dark:text-slate-500">
                        Snart
                      </span>
                    )}
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    {state.reason !== null && !state.planned ? state.reason : tool.description}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {footer}
    </aside>
  );
}
