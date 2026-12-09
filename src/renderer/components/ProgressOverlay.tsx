import type { PdfOperation, TaskProgressEvent } from '../../shared/types';
import { Icon, type IconName } from './Icon';
import { cx } from './studio-catalog';
import type { Toast } from './useStudioSession';

interface ProgressOverlayProps {
  tasks: readonly TaskProgressEvent[];
  toasts: readonly Toast[];
  onDismissToast: (id: string) => void;
}

const OPERATION_LABEL: Readonly<Record<PdfOperation, string>> = {
  merge: 'Kombinerer filer',
  compress: 'Komprimerer',
  encrypt: 'Beskytter PDF',
  ocr: 'Scan og OCR',
  convert: 'Konverterer til PDF',
};

const OPERATION_ICON: Readonly<Record<PdfOperation, IconName>> = {
  merge: 'merge',
  compress: 'compress',
  encrypt: 'lock',
  ocr: 'scan',
  convert: 'upload',
};

/** Flydende kort nederst til højre: progress for lange opgaver + beskeder. */
export function ProgressOverlay({ tasks, toasts, onDismissToast }: ProgressOverlayProps): React.JSX.Element {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-12 right-4 z-40 flex w-80 flex-col gap-2"
    >
      {tasks.map((task) => {
        const failed = task.stage === 'failed';
        const done = task.stage === 'done';
        return (
          <div
            key={task.taskId}
            role="status"
            className="pointer-events-auto rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-100">
              <Icon
                name={failed ? 'alert' : done ? 'check' : OPERATION_ICON[task.operation]}
                size={16}
                className={cx(failed ? 'text-rose-500' : done ? 'text-emerald-500' : 'text-indigo-500')}
              />
              <span className="flex-1">{OPERATION_LABEL[task.operation]}</span>
              <span className="tabular-nums text-xs text-slate-400">{task.percent} %</span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className={cx(
                  'h-full rounded-full transition-[width] duration-500',
                  failed ? 'bg-rose-500' : done ? 'bg-emerald-500' : 'bg-gradient-to-r from-emerald-400 to-indigo-500',
                )}
                style={{ width: `${task.percent}%` }}
              />
            </div>
            <p className="mt-1.5 truncate text-xs text-slate-500 dark:text-slate-400" title={task.message}>
              {task.message}
            </p>
          </div>
        );
      })}

      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.tone === 'error' ? 'alert' : 'status'}
          className={cx(
            'pointer-events-auto flex items-start gap-2 rounded-xl border p-3 text-sm shadow-xl',
            toast.tone === 'error' &&
              'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-950 dark:text-rose-200',
            toast.tone === 'success' &&
              'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950 dark:text-emerald-200',
            toast.tone === 'info' &&
              'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200',
          )}
        >
          <Icon
            name={toast.tone === 'error' ? 'alert' : toast.tone === 'success' ? 'check' : 'info'}
            size={16}
            className="mt-0.5 shrink-0"
          />
          <span className="flex-1">{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismissToast(toast.id)}
            aria-label="Luk besked"
            className="rounded p-0.5 opacity-60 hover:opacity-100"
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
