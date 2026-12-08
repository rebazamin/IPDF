import { Icon } from './Icon';
import { cx, WORKSPACES, type WorkspaceId } from './studio-catalog';

interface WorkspaceRailProps {
  activeWorkspace: WorkspaceId;
  panelOpen: boolean;
  onSelectWorkspace: (id: WorkspaceId) => void;
}

/** Smal ikonbjælke til venstre. Klik på aktivt område klapper panelet ind/ud. */
export function WorkspaceRail({ activeWorkspace, panelOpen, onSelectWorkspace }: WorkspaceRailProps): React.JSX.Element {
  return (
    <nav
      aria-label="Arbejdsområder"
      className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-slate-200 bg-white py-2 dark:border-slate-800 dark:bg-slate-950"
    >
      {WORKSPACES.map((workspace) => {
        const active = workspace.id === activeWorkspace && panelOpen;
        return (
          <button
            key={workspace.id}
            type="button"
            title={workspace.label}
            aria-label={workspace.label}
            aria-pressed={active}
            onClick={() => onSelectWorkspace(workspace.id)}
            className={cx(
              'relative flex h-10 w-10 items-center justify-center rounded-lg transition-colors',
              active
                ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100',
            )}
          >
            {active && <span className="absolute -left-2 h-5 w-0.5 rounded-full bg-indigo-500" />}
            <Icon name={workspace.icon} size={20} />
          </button>
        );
      })}
    </nav>
  );
}
