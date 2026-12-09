import { CheckCircle2, RotateCw, Trash2, X, XCircle } from 'lucide-react';
import type { DownloadTask } from '../types/hongguo.ts';

interface DownloadQueueDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  tasks: DownloadTask[];
  onCancelTask: (taskId: string) => void;
  onRetryTask: (taskId: string) => void;
  onClearFinished: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function statusLabel(status: DownloadTask['status']): string {
  switch (status) {
    case 'queued':
      return 'កំពុងរង់ចាំ';
    case 'resolving':
      return 'កំពុងដោះសោរ Link';
    case 'downloading':
      return 'កំពុងទាញយក';
    case 'decrypting':
      return 'កំពុងរៀបចំ Full HD';
    case 'completed':
      return 'បានសម្រេច';
    case 'error':
      return 'បរាជ័យ';
    case 'cancelled':
      return 'បានបោះបង់';
  }
}

export function DownloadQueueDrawer({
  isOpen,
  onClose,
  tasks,
  onCancelTask,
  onRetryTask,
  onClearFinished,
}: DownloadQueueDrawerProps) {
  if (!isOpen) return null;

  const activeCount = tasks.filter(
    (t) => t.status === 'queued' || t.status === 'resolving' || t.status === 'downloading' || t.status === 'decrypting'
  ).length;
  const completedCount = tasks.filter((t) => t.status === 'completed').length;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/78 sm:backdrop-blur-xs">
      <div
        className="flex h-full w-full max-w-lg flex-col border-l border-white/10 bg-[#0E1118]"
        role="dialog"
        aria-modal="true"
        aria-label="Download Queue"
      >
        <div className="flex items-center justify-between border-b border-white/8 px-5 py-4">
          <div>
            <h2 className="font-display text-base leading-[1.45] text-white">
              តារាងទាញយកវីដេអូ
            </h2>
            <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
              កំពុងដំណើរការ {activeCount} · រួចរាល់ {completedCount} · សរុប {tasks.length}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {tasks.some((t) => t.status === 'completed' || t.status === 'cancelled' || t.status === 'error') && (
              <button
                type="button"
                onClick={onClearFinished}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#121620] px-3 py-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>សម្អាត</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close download queue"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-[#121620] text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
          {tasks.length === 0 ? (
            <div className="rounded-2xl border border-white/8 bg-[#121620] p-8 text-center">
              <p className="text-sm text-slate-300">
                មិនទាន់មានវីដេអូក្នុងតារាងទាញយកទេ។
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                ជ្រើសរើសរឿងណាមួយ ហើយចុច “ទាញយកទាំងអស់” ឬ “MP4” តាមភាគ។
              </p>
            </div>
          ) : (
            tasks.map((task) => {
              const isWorking =
                task.status === 'queued' ||
                task.status === 'resolving' ||
                task.status === 'downloading' ||
                task.status === 'decrypting';

              return (
                <div
                  key={task.taskId}
                  className="rounded-2xl border border-white/8 bg-[#121620] p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs text-slate-400">
                        {task.seriesTitle}
                      </p>
                      <p className="mt-0.5 truncate text-sm text-white tabular-nums">
                        ភាគទី {String(task.episodeNumber).padStart(3, '0')} ·{' '}
                        {(task.resolvedCodec || task.codec) === 'original' ? 'Original' : 'H.264'} ·{' '}
                        {task.quality === 'max' ? 'Auto Max' : task.quality}
                        {task.resolvedResolution ? ` (${task.resolvedResolution})` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {task.status === 'completed' && (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                      )}
                      {task.status === 'error' && (
                        <button
                          type="button"
                          onClick={() => onRetryTask(task.taskId)}
                          title="Retry"
                          className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#1A202E] text-slate-200 hover:text-white cursor-pointer"
                        >
                          <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                      {isWorking && (
                        <button
                          type="button"
                          onClick={() => onCancelTask(task.taskId)}
                          title="Cancel"
                          className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#1A202E] text-slate-300 hover:text-rose-400 cursor-pointer"
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Progress bar */}
                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full transition-all duration-150 ${
                        task.status === 'completed'
                          ? 'bg-emerald-500'
                          : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, task.progress))}%` }}
                    />
                  </div>

                  <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                    <span
                      className={
                        task.status === 'completed'
                          ? 'text-emerald-400'
                          : task.status === 'error'
                          ? 'text-rose-400'
                          : 'text-slate-300'
                      }
                    >
                      {task.stageLabel || statusLabel(task.status)}
                    </span>
                    <span>
                      {task.totalBytes > 0
                        ? `${formatBytes(Math.min(task.loadedBytes, task.totalBytes))} / ${formatBytes(task.totalBytes)}`
                        : task.progress > 0
                        ? `${task.progress}%`
                        : ''}
                      {task.speedMbps > 0 ? ` · ${task.speedMbps} Mbps` : ''}
                    </span>
                  </div>

                  {task.error && (
                    <p className="mt-1.5 text-xs text-rose-400">{task.error}</p>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
