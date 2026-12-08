import type { ToolType } from '../../shared/types';
import { Icon } from './Icon';
import { cx, DOCK_TOOLS } from './studio-catalog';

interface FloatingDockProps {
  activeTool: ToolType;
  disabled: boolean;
  onSelectTool: (tool: ToolType) => void;
  /** Udelades indtil historik findes i storen – knappen vises da deaktiveret. */
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  shortcutModifier: string;
}

/** Svævende værktøjs-dock i bunden af lærredet med alle ToolType-værktøjer. */
export function FloatingDock({
  activeTool,
  disabled,
  onSelectTool,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  shortcutModifier,
}: FloatingDockProps): React.JSX.Element {
  const buttonBase =
    'flex h-9 w-9 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-35';

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-10 flex justify-center">
      <div
        role="toolbar"
        aria-label="Værktøjer"
        className="pointer-events-auto flex items-center gap-1 rounded-2xl border border-slate-200 bg-white/90 p-1.5 shadow-2xl shadow-slate-900/10 backdrop-blur dark:border-slate-700/80 dark:bg-slate-950/85 dark:shadow-black/40"
      >
        {DOCK_TOOLS.map((entry) => {
          const active = entry.tool === activeTool;
          return (
            <button
              key={entry.tool}
              type="button"
              disabled={disabled}
              title={`${entry.label} (${entry.shortcut})`}
              aria-label={entry.label}
              aria-pressed={active}
              onClick={() => onSelectTool(entry.tool)}
              className={cx(
                buttonBase,
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
              )}
            >
              <Icon name={entry.icon} />
            </button>
          );
        })}
        <span className="mx-1 h-6 w-px bg-slate-200 dark:bg-slate-700" />
        <button
          type="button"
          disabled={disabled || onUndo === undefined || !canUndo}
          onClick={onUndo}
          title={`Fortryd (${shortcutModifier}Z)`}
          aria-label="Fortryd"
          className={cx(buttonBase, 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800')}
        >
          <Icon name="undo" />
        </button>
        <button
          type="button"
          disabled={disabled || onRedo === undefined || !canRedo}
          onClick={onRedo}
          title={`Annullér fortryd (⇧${shortcutModifier}Z)`}
          aria-label="Annullér fortryd"
          className={cx(buttonBase, 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800')}
        >
          <Icon name="redo" />
        </button>
      </div>
    </div>
  );
}
