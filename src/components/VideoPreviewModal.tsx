import { Download, Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  DramaEpisode,
  EpisodePlaybackMeta,
  ThreadMode,
  VideoCodec,
  VideoQuality,
} from '../types/hongguo.ts';
import { downloadEpisodeOptimized } from '../utils/episodeDownloadEngine.ts';
import { fetchJsonWithRetry } from '../utils/http.ts';

interface VideoPreviewModalProps {
  episode: DramaEpisode | null;
  seriesTitle: string;
  quality: VideoQuality;
  codec: VideoCodec;
  threads: ThreadMode;
  onClose: () => void;
  onDownloadEpisode: (episode: DramaEpisode, quality: VideoQuality) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function VideoPreviewModal({
  episode,
  seriesTitle,
  quality,
  codec,
  threads,
  onClose,
  onDownloadEpisode,
}: VideoPreviewModalProps) {
  const [activeQuality, setActiveQuality] = useState<VideoQuality>(quality);
  const [meta, setMeta] = useState<EpisodePlaybackMeta | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);

  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [prepStatus, setPrepStatus] = useState<string>('កំពុងរៀបចំវីដេអូ H.264...');
  const [prepPct, setPrepPct] = useState<number>(5);
  const [prepError, setPrepError] = useState<string | null>(null);

  useEffect(() => {
    setActiveQuality(quality);
  }, [quality, episode]);

  useEffect(() => {
    if (!episode) {
      setMeta(null);
      return;
    }
    let cancelled = false;
    setLoadingMeta(true);
    fetchJsonWithRetry<EpisodePlaybackMeta>(
      `/api/hongguo/episode-info?episodeId=${encodeURIComponent(episode.id)}`,
      { maxRetries: 1 }
    )
      .then((data) => {
        if (!cancelled && data?.streams) {
          setMeta(data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingMeta(false);
      });
    return () => {
      cancelled = true;
    };
  }, [episode]);

  // Prepare preview video with 10x GPU H.264 acceleration (with automatic server fallback)
  useEffect(() => {
    if (!episode) {
      setPreviewSrc(null);
      setPrepError(null);
      return;
    }

    const controller = new AbortController();
    let active = true;
    let objectUrl: string | null = null;
    let activeServerJobId: string | null = null;

    setPreviewSrc(null);
    setPrepError(null);
    setPrepPct(5);
    setPrepStatus('កំពុងរៀបចំវីដេអូ H.264 Full HD...');

    void (async () => {
      try {
        const result = await downloadEpisodeOptimized({
          episodeId: episode.id,
          episodeNumber: episode.number,
          quality: activeQuality,
          threads,
          codec: 'h264',
          signal: controller.signal,
          onJobId: (id) => {
            activeServerJobId = id;
          },
          onProgress: (upd) => {
            if (!active) return;
            setPrepStatus(upd.stageLabel);
            setPrepPct(upd.progress);
          },
        });

        if (!active) return;
        objectUrl = URL.createObjectURL(result.blob);
        setPrepPct(100);
        setPreviewSrc(objectUrl);
      } catch (err) {
        if (!active || (err as Error)?.name === 'AbortError') return;
        setPrepError(err instanceof Error ? err.message : 'មិនអាចចាក់វីដេអូសាកល្បងបានទេ');
      }
    })();

    return () => {
      active = false;
      controller.abort();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      if (activeServerJobId) {
        fetch(`/api/hongguo/episodes/prepare/${encodeURIComponent(activeServerJobId)}`, {
          method: 'DELETE',
        }).catch(() => {});
      }
    };
  }, [episode, activeQuality, threads, codec]);

  if (!episode) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 sm:backdrop-blur-xs">
      <div
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0E1118]"
        role="dialog"
        aria-modal="true"
        aria-label="Full Episode Video Preview"
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/8 px-4 py-3.5 sm:px-5">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs text-slate-400">{seriesTitle}</p>
            <h3 className="truncate font-display text-sm leading-[1.45] text-white tabular-nums sm:text-base">
              ភាគទី {String(episode.number).padStart(3, '0')} · {episode.title} (H.264)
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close video preview"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#121620] text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Full-Length Video Player */}
        <div className="flex min-h-[260px] items-center justify-center bg-black">
          {previewSrc ? (
            <video
              key={previewSrc}
              src={previewSrc}
              controls
              autoPlay
              playsInline
              className="max-h-[58vh] w-full object-contain"
            />
          ) : prepError ? (
            <div className="p-6 text-center">
              <p className="text-sm text-rose-400">{prepError}</p>
            </div>
          ) : (
            <div className="flex w-full max-w-xs flex-col items-center gap-3 p-6 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-amber-400" aria-hidden="true" />
              <p className="text-xs text-slate-200 tabular-nums">{prepStatus}</p>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-amber-500 transition-all duration-200"
                  style={{ width: `${prepPct}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Stream Quality Inspection & Download Footer */}
        <div className="border-t border-white/8 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {loadingMeta ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>កំពុងពិនិត្យកម្រិតវីដេអូ...</span>
                </span>
              ) : meta?.streams?.length ? (
                <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/8 bg-[#121620] p-1">
                  {meta.streams.map((st, idx) => {
                    const def = st.definition as VideoQuality;
                    const isActive =
                      activeQuality === def || (activeQuality === 'max' && idx === 0);
                    return (
                      <button
                        key={st.definition}
                        type="button"
                        onClick={() => setActiveQuality(def)}
                        className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs transition-colors cursor-pointer tabular-nums ${
                          isActive
                            ? 'bg-rose-600 text-white'
                            : 'text-slate-300 hover:text-white hover:bg-white/5'
                        }`}
                      >
                        {st.definition} {st.size ? `(${formatBytes(st.size)})` : ''}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="text-xs text-slate-400">
                  កម្រិតដើម: {activeQuality === 'max' ? 'ខ្ពស់បំផុតតាមរឿង' : activeQuality} · MP4 Full Length
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                onDownloadEpisode(
                  episode,
                  activeQuality === 'max' && meta?.streams?.[0]?.definition
                    ? meta.streams[0].definition
                    : activeQuality
                )
              }
              className="flex min-h-[44px] max-w-full items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs text-white hover:bg-rose-500 cursor-pointer shrink-0"
            >
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                ទាញយកភាគនេះ (
                {activeQuality === 'max'
                  ? meta?.streams?.[0]?.definition || 'Max HD'
                  : activeQuality}
                )
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
