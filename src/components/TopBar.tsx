import { SlidersHorizontal } from 'lucide-react';

interface TopBarProps {
  activeQueueCount: number;
  hasSelectedDrama: boolean;
  onGoHome: () => void;
  onScrollTo: (sectionId: string) => void;
  onOpenSettings: () => void;
  onOpenQueue: () => void;
  onPrimaryAction: () => void;
}

export function TopBar({
  activeQueueCount,
  hasSelectedDrama,
  onGoHome,
  onScrollTo,
  onOpenSettings,
  onOpenQueue,
  onPrimaryAction,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0B0D12]/92 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1320px] items-center justify-between gap-2.5 px-3.5 sm:h-16 sm:gap-5 sm:px-6 lg:px-8">
        {/* Zone 1: Responsive truncated wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onGoHome();
          }}
          className="min-w-0 truncate font-display text-[15px] font-bold tracking-tight text-white transition-colors hover:text-rose-400 sm:text-lg"
        >
          Hongguo Downloader Pro
        </a>

        {/* Zone 2: Clean single-line navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-normal text-slate-300">
          <button
            type="button"
            onClick={onGoHome}
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            ទំព័រដើម
          </button>
          <button
            type="button"
            onClick={() => {
              if (hasSelectedDrama) {
                onGoHome();
              } else {
                onScrollTo('link-checker');
              }
            }}
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            ឆែកលីង
          </button>
          <button
            type="button"
            onClick={() => onScrollTo('recommendations')}
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            រឿងណែនាំ
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            ការកំណត់
          </button>
          <button
            type="button"
            onClick={onOpenQueue}
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
          >
            {activeQueueCount > 0 ? `តារាងទាញយក (${activeQueueCount})` : 'តារាងទាញយក'}
          </button>
        </nav>

        {/* Zone 3: Mobile Settings shortcut + Primary action */}
        <div className="flex items-center gap-1.5 shrink-0 sm:gap-2">
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="ការកំណត់"
            title="ការកំណត់ (Settings)"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/12 bg-[#141A26] text-slate-200 transition-colors hover:border-white/25 hover:text-white cursor-pointer sm:h-10 sm:w-10 md:hidden"
          >
            <SlidersHorizontal className="h-4 w-4 text-amber-400" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onPrimaryAction}
            className="min-h-[36px] max-w-[140px] truncate rounded-xl bg-rose-600 px-3 py-1.5 text-[11px] font-medium text-white shadow-sm shadow-rose-600/20 transition-colors hover:bg-rose-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500 whitespace-nowrap shrink-0 cursor-pointer tabular-nums sm:min-h-[40px] sm:max-w-none sm:px-4 sm:py-2 sm:text-xs"
          >
            {hasSelectedDrama
              ? 'ទាញយកទាំងអស់'
              : activeQueueCount > 0
              ? `តារាង (${activeQueueCount})`
              : 'តារាងទាញយក'}
          </button>
        </div>
      </div>
    </header>
  );
}
