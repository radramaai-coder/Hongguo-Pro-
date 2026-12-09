import {
  Archive,
  Check,
  CheckSquare,
  ChevronDown,
  CloudDownload,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Play,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  Square,
  Unlock,
  X,
} from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';
import type {
  DramaDetail,
  DramaEpisode,
  VideoQuality,
  ZipJobProgress,
} from '../types/hongguo.ts';
import { DramaPoster } from './DramaPoster.tsx';

interface DramaDetailPanelProps {
  drama: DramaDetail | null;
  isLoading: boolean;
  quality: VideoQuality;
  codec?: 'h264' | 'original';
  onQualityChange: (q: VideoQuality) => void;
  onBackHome: () => void;
  onOpenSettings: () => void;
  onQueueEpisodes: (episodes: DramaEpisode[]) => void;
  onDownloadZip: (episodes: DramaEpisode[], splitSize: number | 'all', includePoster: boolean) => void;
  zipJob: ZipJobProgress | null;
  onRedownloadZip: (job: ZipJobProgress) => void;
  onCancelZipJob: () => void;
  onPreviewEpisode: (episode: DramaEpisode) => void;
  downloadingIds: Set<string>;
  completedIds: Set<string>;
}

const DEFAULT_QUALITIES: Array<{ value: VideoQuality; label: string }> = [
  { value: '2k', label: '2K (1440p)' },
  { value: '1080p', label: '1080p Full HD' },
  { value: '720p', label: '720p HD' },
  { value: '540p', label: '540p' },
  { value: '480p', label: '480p' },
  { value: '360p', label: '360p' },
];

export const DramaDetailPanel = memo(function DramaDetailPanel({
  drama,
  isLoading,
  quality,
  codec = 'h264',
  onQualityChange,
  onBackHome,
  onOpenSettings,
  onQueueEpisodes,
  onDownloadZip,
  zipJob,
  onRedownloadZip,
  onCancelZipJob,
  onPreviewEpisode,
  downloadingIds,
  completedIds,
}: DramaDetailPanelProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rangeOpen, setRangeOpen] = useState(false);
  const [rangeStart, setRangeStart] = useState<string>('1');
  const [rangeEnd, setRangeEnd] = useState<string>('');
  const [downloadFormat, setDownloadFormat] = useState<'mp4' | 'zip'>('mp4');
  const [zipSplitSize, setZipSplitSize] = useState<number | 'all'>('all');
  const [includePosterInZip, setIncludePosterInZip] = useState(true);
  const [previewMode, setPreviewMode] = useState(false);
  const [savingPoster, setSavingPoster] = useState(false);
  const [posterSaved, setPosterSaved] = useState(false);
  const [posterError, setPosterError] = useState<string | null>(null);

  const isZipping = zipJob?.status === 'building' || zipJob?.status === 'transferring';

  useEffect(() => {
    if (drama) {
      setSelectedIds(new Set(drama.episodes.map((e) => e.id)));
      setRangeStart('1');
      setRangeEnd(String(drama.episodes.length));
      setPreviewMode(false);
      setRangeOpen(false);
      setPosterSaved(false);
      setPosterError(null);
    } else {
      setSelectedIds(new Set());
    }
  }, [drama]);

  const selectedEpisodes = useMemo(() => {
    if (!drama) return [];
    return drama.episodes.filter((e) => selectedIds.has(e.id));
  }, [drama, selectedIds]);

  const supportedQualityOptions = useMemo(() => {
    if (drama?.supportedStreams && drama.supportedStreams.length > 0) {
      return drama.supportedStreams.map((s) => {
        const defLower = s.definition.toLowerCase();
        const is2k = defLower.includes('2k') || defLower.includes('1440') || Math.min(s.width || 0, s.height || 0) >= 1440;
        return {
          value: s.definition as VideoQuality,
          label: is2k
            ? `2K Ultra HD (${s.width}×${s.height})`
            : s.definition === '1080p'
            ? `1080p Full HD (${s.width}×${s.height})`
            : s.definition === '720p'
            ? `720p HD (${s.width}×${s.height})`
            : `${s.definition} (${s.width}×${s.height})`,
          size: s.size || 0,
        };
      });
    }
    return DEFAULT_QUALITIES.map((q) => ({ ...q, size: 0 }));
  }, [drama?.supportedStreams]);

  const estimatedSizeMb = useMemo(() => {
    if (selectedEpisodes.length === 0) return 0;
    const stream =
      drama?.supportedStreams?.find((s) =>
        quality === 'max' ? true : s.definition.toLowerCase() === quality.toLowerCase()
      ) || drama?.supportedStreams?.[0];

    // Base estimate per episode from real stream bytes or fallback heuristic
    const basePerEpMb = stream?.size
      ? stream.size / (1024 * 1024)
      : quality === '360p'
      ? 2.2
      : quality === '480p'
      ? 3.2
      : quality === '540p'
      ? 4.0
      : quality === '720p'
      ? 6.0
      : quality === '2k' || quality === '1440p'
      ? 16.5
      : 10.5;

    const codecMultiplier = codec === 'original' ? 1 : 1.65;
    return Math.round(selectedEpisodes.length * basePerEpMb * codecMultiplier);
  }, [drama?.supportedStreams, quality, codec, selectedEpisodes.length]);

  if (!isLoading && !drama) {
    return null;
  }

  const toggleEpisode = (ep: DramaEpisode) => {
    if (previewMode) {
      onPreviewEpisode(ep);
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(ep.id)) next.delete(ep.id);
      else next.add(ep.id);
      return next;
    });
  };

  const selectAll = () => {
    if (!drama) return;
    setSelectedIds(new Set(drama.episodes.map((e) => e.id)));
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  const invertSelection = () => {
    if (!drama) return;
    setSelectedIds((prev) => {
      const next = new Set<string>();
      for (const ep of drama.episodes) {
        if (!prev.has(ep.id)) next.add(ep.id);
      }
      return next;
    });
  };

  const applyRange = () => {
    if (!drama) return;
    const start = Math.max(1, Number(rangeStart) || 1);
    const end = Math.min(drama.episodes.length, Number(rangeEnd) || drama.episodes.length);
    const next = new Set<string>();
    for (const ep of drama.episodes) {
      if (ep.number >= start && ep.number <= end) {
        next.add(ep.id);
      }
    }
    setSelectedIds(next);
  };

  const handleDownloadPoster = async () => {
    if (!drama?.coverUrl || savingPoster) return;
    setSavingPoster(true);
    setPosterError(null);
    try {
      const cleanName = drama.title.replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 60) || 'Hongguo_Poster';
      const targetUrl = drama.coverUrl.startsWith('/api/proxy/image')
        ? `${drama.coverUrl}&hq=1&download=1&filename=${encodeURIComponent(`${cleanName}_Poster`)}`
        : `/api/proxy/image?url=${encodeURIComponent(drama.coverUrl)}&hq=1&download=1&filename=${encodeURIComponent(`${cleanName}_Poster`)}`;

      const res = await fetch(targetUrl);
      if (!res.ok) throw new Error('មិនអាចទាញយករូបគម្របបានទេ');
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new Error('មិនអាចទាញយករូបគម្របបានទេ');
      }
      const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${cleanName}_Poster.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setPosterSaved(true);
      setTimeout(() => setPosterSaved(false), 2500);
    } catch (err) {
      setPosterError(err instanceof Error ? err.message : 'មិនអាចទាញយករូបគម្របបានទេ');
    } finally {
      setSavingPoster(false);
    }
  };

  const zipPct = (() => {
    if (!zipJob) return 0;
    if (zipJob.status === 'downloaded') return 100;
    if (zipJob.status === 'transferring' && zipJob.totalBytes > 0) {
      return Math.min(99, Math.round(((zipJob.downloadedBytes || 0) / zipJob.totalBytes) * 100));
    }
    if (zipJob.totalCount > 0) {
      return Math.round((zipJob.completedCount / zipJob.totalCount) * 100);
    }
    return 0;
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 sm:items-center sm:p-4 sm:backdrop-blur-xs"
      onClick={onBackHome}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-white/12 bg-[#0F172A] shadow-2xl sm:rounded-3xl"
        role="dialog"
        aria-modal="true"
        aria-label="ព័ត៌មានរឿង និងជ្រើសរើសភាគ"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Drag Handle */}
        <div className="mx-auto mt-3 h-1 w-10 rounded-full bg-slate-600 sm:hidden" aria-hidden="true" />

        {/* Sheet Header */}
        <div className="flex items-center justify-between gap-2.5 border-b border-white/10 px-4 py-3 sm:px-6 sm:py-3.5">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Sparkles className="h-4 w-4 shrink-0 text-amber-400 sm:h-5 sm:w-5" aria-hidden="true" />
            <h2 className="font-display text-[15px] text-white truncate sm:text-lg">
              ព័ត៌មានរឿង និងជ្រើសរើសភាគ
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 sm:gap-2">
            <button
              type="button"
              onClick={onOpenSettings}
              title="ការកំណត់ (Settings)"
              aria-label="បើកការកំណត់"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#162033] text-slate-300 transition-colors hover:text-white cursor-pointer sm:h-10 sm:w-10"
            >
              <SlidersHorizontal className="h-4 w-4 text-amber-400" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onBackHome}
              title="បិទផ្ទាំងរឿង"
              aria-label="បិទផ្ទាំងរឿង"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#162033] text-slate-300 transition-colors hover:text-white cursor-pointer sm:h-10 sm:w-10"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Loading State */}
        {isLoading && !drama ? (
          <div className="flex-1 overflow-y-auto px-4 py-6 space-y-4 sm:px-6">
            <div className="flex items-center gap-4">
              <div className="h-24 w-18 shrink-0 animate-pulse rounded-xl bg-[#162033]" />
              <div className="flex-1 space-y-2.5">
                <div className="h-5 w-3/4 animate-pulse rounded bg-[#162033]" />
                <div className="h-3.5 w-1/2 animate-pulse rounded bg-[#162033]" />
              </div>
            </div>
            <div className="h-12 w-full animate-pulse rounded-xl bg-[#162033]" />
            <div className="h-20 w-full animate-pulse rounded-2xl bg-[#162033]" />
            <div className="grid grid-cols-5 gap-2 pt-2">
              {Array.from({ length: 15 }).map((_, i) => (
                <div key={i} className="h-12 animate-pulse rounded-xl bg-[#162033]" />
              ))}
            </div>
          </div>
        ) : drama ? (
          <>
            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-4 sm:px-6">
              {/* Compact Drama Summary Bar */}
              <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-[#131C31] p-3 shadow-md shadow-black/20">
                <div className="h-20 w-14 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#162033]">
                  <DramaPoster
                    src={drama.coverUrl}
                    alt={drama.title}
                    title={drama.title}
                    className="h-full w-full"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-sm leading-snug text-white line-clamp-2 sm:text-base">
                    {drama.title}
                  </h3>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 tabular-nums sm:text-xs">
                    <span className="inline-flex items-center gap-1 text-emerald-400">
                      <Unlock className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>ដោះសោរគ្រប់ភាគ</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-200">{drama.episodeCount} ភាគ</span>
                    {drama.maxDefinition && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-300">{drama.maxDefinition}</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0 sm:gap-1.5">
                  {drama.coverUrl && (
                    <button
                      type="button"
                      onClick={handleDownloadPoster}
                      disabled={savingPoster}
                      title="ទាញយករូបគម្រប (Poster)"
                      aria-label="ទាញយករូបគម្រប (Poster)"
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#1A2540] text-amber-400 transition-colors hover:bg-[#233256] disabled:opacity-60 cursor-pointer sm:h-10 sm:w-10"
                    >
                      {savingPoster ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : posterSaved ? (
                        <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                      ) : (
                        <ImageIcon className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  )}
                  {drama.episodes[0] && (
                    <button
                      type="button"
                      onClick={() => onPreviewEpisode(drama.episodes[0])}
                      title="មើលភាគទី 1 សាកល្បង"
                      aria-label="មើលភាគទី 1 សាកល្បង"
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#1A2540] text-amber-400 transition-colors hover:bg-[#233256] cursor-pointer sm:h-10 sm:w-10"
                    >
                      <Play className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  <a
                    href={drama.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="បើកលើ Hongguo"
                    aria-label="បើកលើ Hongguo"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#1A2540] text-slate-300 transition-colors hover:text-white sm:h-10 sm:w-10"
                  >
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                </div>
              </div>

              {/* Quality Dropdown Row */}
              <div className="flex items-center gap-2.5 sm:gap-3">
                <label
                  htmlFor="drama-quality-select"
                  className="text-xs text-slate-200 whitespace-nowrap shrink-0 sm:text-sm"
                >
                  គុណភាព:
                </label>
                <div className="relative min-w-0 flex-1">
                  <select
                    id="drama-quality-select"
                    value={quality}
                    onChange={(e) => onQualityChange(e.target.value as VideoQuality)}
                    className="h-11 w-full truncate appearance-none rounded-xl border border-white/15 bg-[#162033] pl-3.5 pr-9 text-xs text-white transition-colors focus:border-amber-500 focus:outline-none cursor-pointer sm:text-sm"
                  >
                    <option value="max">
                      {drama.maxDefinition
                        ? `Auto (ខ្ពស់បំផុតតាមរឿង · ${drama.maxDefinition})`
                        : 'Auto (ខ្ពស់បំផុតតាមរឿង · ដល់ 2K)'}
                    </option>
                    {supportedQualityOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-amber-400"
                    aria-hidden="true"
                  />
                </div>
              </div>

              {/* Quick Selection Action Row 1 */}
              <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={selectAll}
                  className="flex min-h-[40px] min-w-0 items-center justify-center gap-1 rounded-xl border border-white/12 bg-[#162033] px-2 py-2 text-[11px] text-slate-200 transition-colors hover:border-white/25 hover:text-white cursor-pointer tabular-nums sm:gap-1.5 sm:px-2.5 sm:text-xs"
                >
                  <CheckSquare className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                  <span className="truncate">ទាំងអស់ ({drama.episodeCount})</span>
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="flex min-h-[40px] min-w-0 items-center justify-center gap-1 rounded-xl border border-white/12 bg-[#162033] px-2 py-2 text-[11px] text-slate-300 transition-colors hover:border-white/25 hover:text-white cursor-pointer sm:gap-1.5 sm:px-2.5 sm:text-xs"
                >
                  <Square className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className="truncate">ដកជ្រើស</span>
                </button>
                <button
                  type="button"
                  onClick={invertSelection}
                  className="flex min-h-[40px] min-w-0 items-center justify-center gap-1 rounded-xl border border-white/12 bg-[#162033] px-2 py-2 text-[11px] text-slate-300 transition-colors hover:border-white/25 hover:text-white cursor-pointer sm:gap-1.5 sm:px-2.5 sm:text-xs"
                >
                  <Repeat className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className="truncate">បញ្ច្រាស</span>
                </button>
              </div>

              {/* Quick Selection Action Row 2: Range + Preview Tap + MP4/ZIP Format */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => setRangeOpen((v) => !v)}
                    className={`flex min-h-[38px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] transition-colors cursor-pointer whitespace-nowrap sm:min-h-[40px] sm:px-3 sm:text-xs ${
                      rangeOpen
                        ? 'border-amber-500/70 bg-amber-500/15 text-amber-300'
                        : 'border-white/12 bg-[#162033] text-amber-400 hover:border-white/25'
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>ជ្រើសចន្លោះ</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPreviewMode((v) => !v)}
                    className={`flex min-h-[38px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] transition-colors cursor-pointer whitespace-nowrap sm:min-h-[40px] sm:px-3 sm:text-xs ${
                      previewMode
                        ? 'border-rose-500/70 bg-rose-500/15 text-rose-300'
                        : 'border-white/12 bg-[#162033] text-slate-300 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{previewMode ? 'បិទសាកល្បង' : 'មើលវីដេអូ'}</span>
                  </button>
                </div>

                {/* Output Mode: Queue MP4 vs Sequential ZIP */}
                <div className="flex shrink-0 items-center gap-1 rounded-xl border border-white/12 bg-[#162033] p-1 text-[11px] sm:text-xs">
                  <button
                    type="button"
                    onClick={() => setDownloadFormat('mp4')}
                    className={`min-h-[30px] rounded-lg px-2.5 py-1 transition-colors cursor-pointer whitespace-nowrap sm:min-h-[32px] sm:px-3 ${
                      downloadFormat === 'mp4'
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    MP4
                  </button>
                  <button
                    type="button"
                    onClick={() => setDownloadFormat('zip')}
                    className={`flex min-h-[30px] items-center gap-1 rounded-lg px-2.5 py-1 transition-colors cursor-pointer whitespace-nowrap sm:min-h-[32px] sm:px-3 ${
                      downloadFormat === 'zip'
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Archive className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>ZIP</span>
                  </button>
                </div>
              </div>

              {/* Expandable Range Selector */}
              {rangeOpen && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/12 bg-[#131C31] px-3.5 py-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-400">ពីភាគ</span>
                    <input
                      type="number"
                      min={1}
                      max={drama.episodes.length}
                      value={rangeStart}
                      onChange={(e) => setRangeStart(e.target.value)}
                      aria-label="Start episode"
                      className="h-9 w-14 rounded-lg border border-white/15 bg-[#0F172A] text-center font-mono text-white focus:border-amber-500 focus:outline-none tabular-nums"
                    />
                    <span className="text-slate-500">-</span>
                    <span className="text-slate-400">ដល់</span>
                    <input
                      type="number"
                      min={1}
                      max={drama.episodes.length}
                      value={rangeEnd}
                      onChange={(e) => setRangeEnd(e.target.value)}
                      aria-label="End episode"
                      className="h-9 w-14 rounded-lg border border-white/15 bg-[#0F172A] text-center font-mono text-white focus:border-amber-500 focus:outline-none tabular-nums"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={applyRange}
                    className="min-h-[36px] rounded-lg bg-amber-500 px-4 py-1.5 font-semibold text-slate-950 transition-colors hover:bg-amber-400 cursor-pointer"
                  >
                    អនុវត្ត
                  </button>
                </div>
              )}

              {/* ZIP Split & Poster Options when ZIP Mode is Active */}
              {downloadFormat === 'zip' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-white/10 bg-[#131C31] p-1.5 text-[11px] sm:text-xs">
                    {(
                      [
                        { value: 'all', label: '1 ZIP ទាំងអស់' },
                        { value: 30, label: '30 ភាគ / ZIP' },
                        { value: 50, label: '50 ភាគ / ZIP' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={String(opt.value)}
                        type="button"
                        disabled={isZipping}
                        onClick={() => setZipSplitSize(opt.value)}
                        className={`min-h-[36px] min-w-0 truncate rounded-lg px-2 py-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                          zipSplitSize === opt.value
                            ? 'bg-white/15 text-white font-medium'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {drama.coverUrl && (
                    <label className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#131C31] px-3.5 py-2.5 text-xs text-slate-200 cursor-pointer">
                      <span className="flex min-w-0 items-center gap-2">
                        <ImageIcon className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                        <span className="truncate">ភ្ជាប់រូបគម្រប (Poster) ចូលក្នុង ZIP</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={includePosterInZip}
                        disabled={isZipping}
                        onChange={(e) => setIncludePosterInZip(e.target.checked)}
                        className="h-4 w-4 shrink-0 accent-amber-500 cursor-pointer"
                      />
                    </label>
                  )}
                </div>
              )}

              {posterError && (
                <p className="text-xs text-rose-400" role="alert">
                  {posterError}
                </p>
              )}

              {/* Live Sequential ZIP Progress Strip */}
              {zipJob && (
                <div className="rounded-xl border border-white/12 bg-[#131C31] p-3.5 text-xs space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="leading-relaxed text-white tabular-nums">
                      {zipJob.partLabel && (
                        <span className="mr-1.5 text-amber-400">{zipJob.partLabel} ·</span>
                      )}
                      {zipJob.status === 'building' && (
                        <span>
                          កំពុងដោះសោរ និងខ្ចប់ភាគទី {zipJob.completedCount} / {zipJob.totalCount} ចូល ZIP
                          {zipJob.totalBytes > 0
                            ? ` · ${(zipJob.totalBytes / (1024 * 1024)).toFixed(1)} MB`
                            : ''}
                        </span>
                      )}
                      {(zipJob.status === 'ready' || zipJob.status === 'transferring') && (
                        <span className="text-sky-300">
                          កំពុងទាញយក ZIP ({((zipJob.downloadedBytes || 0) / (1024 * 1024)).toFixed(1)} / {(zipJob.totalBytes / (1024 * 1024)).toFixed(1)} MB)
                        </span>
                      )}
                      {zipJob.status === 'downloaded' && (
                        <span className="text-emerald-400">
                          ទាញយក ZIP រួចរាល់ ({zipJob.completedCount} / {zipJob.totalCount} ភាគ · {(zipJob.totalBytes / (1024 * 1024)).toFixed(1)} MB)
                        </span>
                      )}
                      {zipJob.status === 'error' && (
                        <span className="text-rose-400">{zipJob.error || 'ការខ្ចប់ ZIP បរាជ័យ'}</span>
                      )}
                      {zipJob.status === 'cancelled' && (
                        <span className="text-slate-400">បានបោះបង់ការខ្ចប់ ZIP</span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 tabular-nums">
                      {isZipping && (
                        <button
                          type="button"
                          onClick={onCancelZipJob}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-white/12 bg-[#0F172A] px-2.5 py-1 text-slate-300 hover:text-rose-400 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>បោះបង់</span>
                        </button>
                      )}
                      {(zipJob.status === 'downloaded' || zipJob.status === 'ready') && zipJob.downloadUrl && (
                        <button
                          type="button"
                          onClick={() => onRedownloadZip(zipJob)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1 text-white hover:bg-emerald-500 cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>ទាញយក ZIP ម្ដងទៀត</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full transition-all duration-200 ${
                        zipJob.status === 'downloaded'
                          ? 'bg-emerald-500'
                          : zipJob.status === 'transferring'
                          ? 'bg-sky-500'
                          : 'bg-amber-500'
                      }`}
                      style={{ width: `${zipPct}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Selected Count & Estimated Size */}
              <div className="flex items-center justify-between gap-2 pt-1 text-xs sm:text-sm tabular-nums">
                <span className="font-medium text-amber-400">
                  បានជ្រើស {selectedEpisodes.length} / {drama.episodeCount} ភាគ
                </span>
                <span className="text-slate-300">
                  ទំហំប៉ាន់ស្មាន: ~{estimatedSizeMb} MB
                </span>
              </div>

              {previewMode && (
                <p className="text-xs text-rose-300">
                  មុខងារមើលសាកល្បងកំពុងបើក — ចុចលើលេខភាគណាមួយដើម្បីមើលវីដេអូពេញ។
                </p>
              )}

              {/* 5-Column Numbered Tile Grid (Matches Screenshot) */}
              <div className="grid grid-cols-5 gap-2 pb-2 sm:grid-cols-6 md:grid-cols-8">
                {/* Thumbnail Poster Tile */}
                <button
                  type="button"
                  onClick={handleDownloadPoster}
                  disabled={savingPoster || !drama.coverUrl}
                  title="ទាញយករូបគម្រប (Poster)"
                  className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl border px-1 py-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                    posterSaved
                      ? 'border-emerald-500/70 bg-emerald-500/15 text-emerald-300'
                      : 'border-amber-500/60 bg-[#162033] text-amber-400 hover:bg-amber-500/15'
                  }`}
                >
                  {savingPoster ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : posterSaved ? (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ImageIcon className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span className="max-w-full truncate px-1 text-[10px] leading-none">
                    {posterSaved ? 'រួចរាល់' : 'រូបគម្រប'}
                  </span>
                </button>

                {drama.episodes.map((ep) => {
                  const isSelected = selectedIds.has(ep.id);
                  const isDownloading = downloadingIds.has(ep.id);
                  const isDone = completedIds.has(ep.id);

                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => toggleEpisode(ep)}
                      aria-label={`ភាគទី ${ep.number}`}
                      className={`relative flex min-h-[50px] items-center justify-center rounded-xl border font-mono text-xs transition-colors cursor-pointer tabular-nums sm:min-h-[52px] sm:text-sm ${
                        previewMode
                          ? 'border-rose-500/60 bg-rose-500/10 text-white hover:bg-rose-500/20'
                          : isSelected
                          ? 'border-amber-500 bg-amber-500/15 text-white font-semibold'
                          : 'border-white/12 bg-[#162033] text-slate-400 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <span>{String(ep.number).padStart(2, '0')}</span>

                      {previewMode ? (
                        <Play
                          className="absolute right-1.5 top-1.5 h-2.5 w-2.5 text-rose-400"
                          aria-hidden="true"
                        />
                      ) : isDownloading ? (
                        <Loader2
                          className="absolute right-1.5 top-1.5 h-2.5 w-2.5 animate-spin text-amber-400"
                          aria-hidden="true"
                        />
                      ) : isDone ? (
                        <Check
                          className="absolute right-1.5 top-1.5 h-3 w-3 text-emerald-400"
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sticky Bottom CTA Bar */}
            <div className="border-t border-white/10 bg-[#0F172A] px-4 py-3 sm:px-6 sm:py-3.5">
              <button
                type="button"
                disabled={selectedEpisodes.length === 0 || (downloadFormat === 'zip' && isZipping)}
                onClick={() => {
                  if (downloadFormat === 'zip') {
                    onDownloadZip(selectedEpisodes, zipSplitSize, includePosterInZip);
                  } else {
                    onQueueEpisodes(selectedEpisodes);
                  }
                }}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-xs font-semibold text-slate-950 shadow-lg shadow-amber-500/20 transition-colors hover:bg-amber-400 disabled:opacity-50 cursor-pointer tabular-nums sm:min-h-[50px] sm:px-5 sm:text-sm"
              >
                {downloadFormat === 'zip' && isZipping ? (
                  <>
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                    <span className="truncate">
                      {zipJob?.status === 'transferring'
                        ? `កំពុងទាញយក ZIP (${zipPct}%)`
                        : `កំពុងខ្ចប់ ZIP (${zipJob?.completedCount || 0}/${zipJob?.totalCount || selectedEpisodes.length})`}
                    </span>
                  </>
                ) : downloadFormat === 'zip' ? (
                  <>
                    <Archive className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">ខ្ចប់ ZIP ({selectedEpisodes.length} ភាគ)</span>
                  </>
                ) : (
                  <>
                    <CloudDownload className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">ទាញយក MP4 ({selectedEpisodes.length} ភាគ)</span>
                  </>
                )}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
});
