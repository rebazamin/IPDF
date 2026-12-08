import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from './Icon';
import { cx } from './studio-catalog';

export interface DocumentTab {
  id: string;
  fileName: string;
  isDirty: boolean;
}

export type Theme = 'dark' | 'light';

interface TopBarProps {
  tabs: readonly DocumentTab[];
  activeTabId: string | null;
  theme: Theme;
  shortcutModifier: string;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onOpen: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onCloseActive: () => void;
  onToggleTheme: () => void;
  onOpenPalette: () => void;
}

interface MenuItem {
  label: string;
  icon: IconName;
  shortcut: string;
  disabled: boolean;
  run: () => void;
}

export function TopBar({
  tabs,
  activeTabId,
  theme,
  shortcutModifier,
  onSelectTab,
  onCloseTab,
  onOpen,
  onSave,
  onSaveAs,
  onCloseActive,
  onToggleTheme,
  onOpenPalette,
}: TopBarProps): React.JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const hasDocument = activeTabId !== null;

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (menuRef.current !== null && event.target instanceof Node && !menuRef.current.contains(event.target)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const menuItems: MenuItem[] = [
    { label: 'Åbn…', icon: 'folderOpen', shortcut: `${shortcutModifier}O`, disabled: false, run: onOpen },
    { label: 'Gem', icon: 'save', shortcut: `${shortcutModifier}S`, disabled: !hasDocument, run: onSave },
    { label: 'Gem som…', icon: 'saveAs', shortcut: `⇧${shortcutModifier}S`, disabled: !hasDocument, run: onSaveAs },
    { label: 'Luk', icon: 'close', shortcut: '', disabled: !hasDocument, run: onCloseActive },
  ];

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-2 dark:border-slate-800 dark:bg-slate-950">
      <div className="flex items-center gap-2 pl-1 pr-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-indigo-500 text-white">
          <Icon name="logo" size={16} />
        </span>
        <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">IPDF Studio</span>
      </div>

      <div ref={menuRef} className="relative">
        <button
          type="button"
          onClick={() => setMenuOpen((open) => !open)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          Fil <Icon name="chevronDown" size={14} />
        </button>
        {menuOpen && (
          <div
            role="menu"
            className="absolute left-0 top-full z-40 mt-1 w-56 rounded-lg border border-slate-200 bg-white p-1 shadow-xl dark:border-slate-700 dark:bg-slate-900"
          >
            {menuItems.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  setMenuOpen(false);
                  item.run();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Icon name={item.icon} size={16} className="text-slate-500 dark:text-slate-400" />
                <span className="flex-1">{item.label}</span>
                <kbd className="text-xs text-slate-400">{item.shortcut}</kbd>
              </button>
            ))}
          </div>
        )}
      </div>

      <nav aria-label="Åbne dokumenter" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              className={cx(
                'group flex max-w-56 shrink-0 items-center gap-1.5 rounded-md py-1 pl-2.5 pr-1 text-sm',
                active
                  ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-500 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-900',
              )}
            >
              <button type="button" onClick={() => onSelectTab(tab.id)} className="flex min-w-0 items-center gap-1.5">
                <Icon name="file" size={14} className="shrink-0" />
                <span className="truncate">{tab.fileName}</span>
                {tab.isDirty && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-label="Ikke gemt" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onCloseTab(tab.id)}
                aria-label={`Luk ${tab.fileName}`}
                className="rounded p-0.5 opacity-60 hover:bg-slate-200 hover:opacity-100 dark:hover:bg-slate-700"
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          );
        })}
      </nav>

      <button
        type="button"
        onClick={onOpenPalette}
        className="flex w-64 items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-sm text-slate-400 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
      >
        <Icon name="search" size={15} />
        <span className="flex-1 text-left">Søg værktøjer…</span>
        <kbd className="rounded border border-slate-200 px-1.5 text-[11px] dark:border-slate-700">
          {shortcutModifier}K
        </kbd>
      </button>

      <button
        type="button"
        onClick={onToggleTheme}
        title={theme === 'dark' ? 'Skift til lyst tema' : 'Skift til mørkt tema'}
        aria-label={theme === 'dark' ? 'Skift til lyst tema' : 'Skift til mørkt tema'}
        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
      >
        <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
      </button>
    </header>
  );
}
