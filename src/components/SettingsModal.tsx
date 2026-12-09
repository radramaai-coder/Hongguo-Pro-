import { Check, Download, Film, Gauge, Loader2, SlidersHorizontal, Smartphone, X, Zap } from 'lucide-react';
import type { ThreadMode, VideoCodec, VideoQuality } from '../types/hongguo.ts';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  quality: VideoQuality;
  onQualityChange: (q: VideoQuality) => void;
  codec: VideoCodec;
  onCodecChange: (c: VideoCodec) => void;
  threads: ThreadMode;
  onThreadsChange: (t: ThreadMode) => void;
  batchConcurrency: number;
  onBatchConcurrencyChange: (n: number) => void;
  measuredMbps: number | null;
  isProbingSpeed: boolean;
  onRunSpeedProbe: () => void;
}

const QUALITIES: Array<{ value: VideoQuality; label: string }> = [
  { value: 'max', label: 'Auto (ខ្ពស់បំផុតតាមរឿង · ដល់ 2K)' },
  { value: '2k', label: '2K (1440p)' },
  { value: '1080p', label: '1080p Full HD' },
  { value: '720p', label: '720p HD' },
  { value: '540p', label: '540p' },
  { value: '480p', label: '480p' },
  { value: '360p', label: '360p' },
];

const THREAD_OPTIONS: Array<{ value: ThreadMode; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 4, label: '4x' },
  { value: 8, label: '8x' },
  { value: 12, label: '12x' },
  { value: 16, label: '16x' },
];

const CONCURRENCY_OPTIONS = [1, 2, 3, 4];

export function SettingsModal({
  isOpen,
  onClose,
  quality,
  onQualityChange,
  codec,
  onCodecChange,
  threads,
  onThreadsChange,
  batchConcurrency,
  onBatchConcurrencyChange,
  measuredMbps,
  isProbingSpeed,
  onRunSpeedProbe,
}: SettingsModalProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 sm:items-center sm:p-4 sm:backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-white/12 bg-[#0F172A] shadow-2xl sm:rounded-3xl"
        role="dialog"
        aria-modal="true"
        aria-label="ការកំណត់ការទាញយក"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-3 h-1 w-10 rounded-full bg-slate-600 sm:hidden" aria-hidden="true" />

        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
            <h2 className="font-display text-base text-white truncate">
              ការកំណត់ការទាញយក (Settings)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="បិទការកំណត់"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#162033] text-slate-300 transition-colors hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-5 space-y-6">
          {/* 1. Original Video Quality */}
          <div className="space-y-2.5">
            <label className="block text-sm text-white">
              គុណភាពវីដេអូដើម
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {QUALITIES.map((q) => {
                const active = quality === q.value;
                return (
                  <button
                    key={q.value}
                    type="button"
                    onClick={() => onQualityChange(q.value)}
                    className={`flex min-h-[44px] min-w-0 items-center justify-center rounded-xl border px-2.5 py-2 text-[11px] transition-colors cursor-pointer text-center sm:px-3 sm:text-xs ${
                      q.value === 'max' ? 'col-span-2 sm:col-span-3' : ''
                    } ${
                      active
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300 font-medium'
                        : 'border-white/10 bg-[#162033] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <span className="truncate">{q.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 1B. Video Codec (H.264 Fast Full HD vs Original) */}
          <div className="space-y-2.5">
            <label className="flex items-center gap-1.5 text-sm text-white">
              <Film className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <span>ទម្រង់វីដេអូ (Codec)</span>
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onCodecChange('h264')}
                className={`flex min-h-[54px] flex-col items-start justify-center rounded-xl border px-3.5 py-2 text-left transition-colors cursor-pointer ${
                  codec === 'h264'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                    : 'border-white/10 bg-[#162033] text-slate-300 hover:border-white/25 hover:text-white'
                }`}
              >
                <span className="text-xs font-semibold">H.264 GPU 10x Full HD (ណែនាំ)</span>
                <span className="mt-0.5 text-[11px] text-slate-400">
                  បំប្លែងលឿន 10x តាម GPU មិនបាត់គុណភាព · ស្គាល់គ្រប់ឧបករណ៍
                </span>
              </button>
              <button
                type="button"
                onClick={() => onCodecChange('original')}
                className={`flex min-h-[54px] flex-col items-start justify-center rounded-xl border px-3.5 py-2 text-left transition-colors cursor-pointer ${
                  codec === 'original'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                    : 'border-white/10 bg-[#162033] text-slate-300 hover:border-white/25 hover:text-white'
                }`}
              >
                <span className="text-xs font-semibold">Original Stream (HEVC)</span>
                <span className="mt-0.5 text-[11px] text-slate-400">
                  រក្សាទុកដើម មិនបំប្លែង (ឯកសារតូចជាង)
                </span>
              </button>
            </div>
          </div>

          {/* 2. Multi-Thread Speed */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-sm text-white">
                <Zap className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                <span>ល្បឿន (Multi-Thread)</span>
              </span>
              <button
                type="button"
                onClick={onRunSpeedProbe}
                disabled={isProbingSpeed}
                className="inline-flex min-h-[36px] max-w-full items-center gap-1.5 rounded-xl border border-white/10 bg-[#162033] px-3 py-1.5 text-xs text-slate-200 transition-colors hover:bg-[#1E2B45] disabled:opacity-60 cursor-pointer tabular-nums"
              >
                {isProbingSpeed ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" aria-hidden="true" />
                ) : (
                  <Gauge className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                )}
                <span>
                  {measuredMbps !== null ? `${measuredMbps} Mbps` : 'វាស់ល្បឿន Internet'}
                </span>
              </button>
            </div>
            <div className="grid grid-cols-5 gap-2">
              {THREAD_OPTIONS.map((t) => {
                const active = threads === t.value;
                return (
                  <button
                    key={String(t.value)}
                    type="button"
                    onClick={() => onThreadsChange(t.value)}
                    className={`min-h-[44px] rounded-xl border px-2 py-2 text-xs transition-colors cursor-pointer tabular-nums ${
                      active
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300 font-medium'
                        : 'border-white/10 bg-[#162033] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Batch Concurrency */}
          <div className="space-y-2.5">
            <label className="block text-sm text-white">
              ដំណាលគ្នា (ទាញយកម្ដងប៉ុន្មានភាគ)
            </label>
            <div className="grid grid-cols-4 gap-2">
              {CONCURRENCY_OPTIONS.map((n) => {
                const active = batchConcurrency === n;
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => onBatchConcurrencyChange(n)}
                    className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs transition-colors cursor-pointer tabular-nums ${
                      active
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300 font-medium'
                        : 'border-white/10 bg-[#162033] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {n}x
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Native Android Studio Kotlin App Source Export */}
          <div className="rounded-xl border border-amber-500/25 bg-[#131C31] p-3.5 space-y-2.5">
            <div className="flex items-start gap-2.5">
              <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-white">
                  Native Android App (Kotlin + Media3 GPU H.264)
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                  ទាញយកកូដគម្រោង Android Studio ពេញលេញ (មាន GitHub Actions សម្រាប់ Build ជា .APK ដោយឥតគិតថ្លៃ)។
                </p>
              </div>
            </div>
            <a
              href="/api/android-project/download"
              download="HongguoDownloaderPro-AndroidStudio.zip"
              className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-amber-500/50 bg-amber-500/15 px-3 py-2 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/25"
            >
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>ទាញយកគម្រោង Android Studio (.ZIP)</span>
            </a>
          </div>
        </div>

        <div className="border-t border-white/10 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 cursor-pointer"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            <span>រក្សាទុក និងបិទ</span>
          </button>
        </div>
      </div>
    </div>
  );
}
