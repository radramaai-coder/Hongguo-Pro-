import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DownloadQueueDrawer } from './components/DownloadQueueDrawer.tsx';
import { DramaDetailPanel } from './components/DramaDetailPanel.tsx';
import { LinkResolverHero } from './components/LinkResolverHero.tsx';
import { RecommendationsGrid } from './components/RecommendationsGrid.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { TopBar } from './components/TopBar.tsx';
import { VideoPreviewModal } from './components/VideoPreviewModal.tsx';
import type {
  DownloadTask,
  DramaDetail,
  DramaEpisode,
  RecommendationSection,
  ThreadMode,
  VideoCodec,
  VideoQuality,
  ZipJobProgress,
} from './types/hongguo.ts';
import { buildGpuTurboZipBlob, downloadEpisodeOptimized } from './utils/episodeDownloadEngine.ts';
import { fetchJsonWithRetry, parseJsonSafe } from './utils/http.ts';
import { canUseGpuH264Transcode } from './utils/webcodecsTranscoder.ts';

function triggerBrowserSave(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function readStoredSetting<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [linkInput, setLinkInput] = useState('');
  const [quality, setQuality] = useState<VideoQuality>(() =>
    readStoredSetting<VideoQuality>('hg_quality', 'max')
  );
  const [codec, setCodec] = useState<VideoCodec>(() =>
    readStoredSetting<VideoCodec>('hg_codec', 'h264')
  );
  const [threads, setThreads] = useState<ThreadMode>(() =>
    readStoredSetting<ThreadMode>('hg_threads', 'auto')
  );
  const [batchConcurrency, setBatchConcurrency] = useState<number>(() =>
    readStoredSetting<number>('hg_concurrency', 2)
  );
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const [measuredMbps, setMeasuredMbps] = useState<number | null>(null);
  const [isProbingSpeed, setIsProbingSpeed] = useState(false);

  const [sections, setSections] = useState<RecommendationSection[]>([]);
  const [loadingRecs, setLoadingRecs] = useState(true);

  const [selectedDrama, setSelectedDrama] = useState<DramaDetail | null>(null);
  const [isResolvingDrama, setIsResolvingDrama] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const [previewEpisode, setPreviewEpisode] = useState<DramaEpisode | null>(null);
  const [zipJob, setZipJob] = useState<ZipJobProgress | null>(null);

  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [queueTick, setQueueTick] = useState(0);
  const [isQueueOpen, setIsQueueOpen] = useState(false);

  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const taskJobIdsRef = useRef<Map<string, string>>(new Map());
  const runningTaskIdsRef = useRef<Set<string>>(new Set());
  const activeWorkersRef = useRef(0);
  const zipAbortRef = useRef<AbortController | null>(null);
  const zipCancelledRef = useRef(false);
  const resolveAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('hg_quality', JSON.stringify(quality));
      localStorage.setItem('hg_codec', JSON.stringify(codec));
      localStorage.setItem('hg_threads', JSON.stringify(threads));
      localStorage.setItem('hg_concurrency', JSON.stringify(batchConcurrency));
    } catch {
      // ignore storage quota errors
    }
  }, [quality, codec, threads, batchConcurrency]);

  const loadRecommendations = useCallback(async (force = false) => {
    setLoadingRecs(true);
    try {
      const data = await fetchJsonWithRetry<{ sections?: RecommendationSection[] }>(
        `/api/hongguo/recommendations${force ? '?refresh=1' : ''}`,
        { fallbackError: 'មិនអាចទាញយករឿងណែនាំពី Hongguo បានទេ។' }
      );
      if (Array.isArray(data.sections)) {
        setSections(data.sections);
      }
    } catch {
      // Keep existing sections if transient error occurs
    } finally {
      setLoadingRecs(false);
    }
  }, []);

  useEffect(() => {
    loadRecommendations(false);
  }, [loadRecommendations]);

  const sampleDramaIds = useMemo(() => {
    for (const sec of sections) {
      if (sec.items.length > 0) {
        return sec.items.slice(0, 3).map((d) => ({ id: d.id, title: d.title }));
      }
    }
    return [];
  }, [sections]);

  const resolveDrama = useCallback(
    async (inputValue?: string) => {
      const target = (inputValue ?? linkInput).trim();
      if (!target) {
        setResolveError('សូមបញ្ចូល Link ឬ Series ID ពី Hongguo ជាមុនសិន។');
        return;
      }

      resolveAbortRef.current?.abort();
      const controller = new AbortController();
      resolveAbortRef.current = controller;

      setIsResolvingDrama(true);
      setResolveError(null);
      try {
        const data = await fetchJsonWithRetry<{ drama?: DramaDetail }>('/api/hongguo/resolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ input: target }),
          signal: controller.signal,
          maxRetries: 2,
          fallbackError: 'មិនអាចឆែករឿងនេះបានទេ។',
        });
        if (controller.signal.aborted) return;
        if (!data.drama) {
          throw new Error('មិនអាចឆែករឿងនេះបានទេ។');
        }
        setSelectedDrama(data.drama);
        setZipJob((prev) => (prev && prev.status === 'building' ? prev : null));
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) {
          return;
        }
        setResolveError(err instanceof Error ? err.message : 'មានបញ្ហាក្នុងការឆែក Link។');
      } finally {
        if (resolveAbortRef.current === controller) {
          setIsResolvingDrama(false);
        }
      }
    },
    [linkInput]
  );

  const handleSelectRecommended = useCallback(
    (seriesId: string) => {
      const url = `https://hongguoduanju.com/detail?series_id=${seriesId}`;
      setLinkInput(url);
      resolveDrama(url);
    },
    [resolveDrama]
  );

  const runSpeedProbe = useCallback(async () => {
    setIsProbingSpeed(true);
    try {
      const data = await fetchJsonWithRetry<{
        mbps?: number;
        recommendedThreads?: ThreadMode;
      }>('/api/hongguo/speed-probe', { maxRetries: 1 });
      if (typeof data.mbps === 'number') {
        setMeasuredMbps(data.mbps);
        if (data.recommendedThreads) {
          setThreads(data.recommendedThreads);
        }
      }
    } catch {
      // ignore probe errors
    } finally {
      setIsProbingSpeed(false);
    }
  }, []);

  const updateTask = useCallback((taskId: string, patch: Partial<DownloadTask>) => {
    setTasks((prev) => prev.map((t) => (t.taskId === taskId ? { ...t, ...patch } : t)));
  }, []);

  const executeTask = useCallback(
    async (task: DownloadTask) => {
      const controller = new AbortController();
      abortControllersRef.current.set(task.taskId, controller);

      const taskCodec: VideoCodec = task.codec || 'h264';
      const epPad = String(task.episodeNumber).padStart(3, '0');

      updateTask(task.taskId, {
        status: 'resolving',
        progress: 4,
        stageLabel: 'កំពុងភ្ជាប់ Hongguo...',
        error: undefined,
      });

      try {
        const result = await downloadEpisodeOptimized({
          episodeId: task.episodeId,
          episodeNumber: task.episodeNumber,
          quality: task.quality,
          threads: task.threads,
          codec: taskCodec,
          signal: controller.signal,
          onJobId: (jobId) => {
            if (jobId) taskJobIdsRef.current.set(task.taskId, jobId);
            else taskJobIdsRef.current.delete(task.taskId);
          },
          onProgress: (upd) => {
            updateTask(task.taskId, {
              status: upd.status,
              progress: upd.progress,
              stageLabel: upd.stageLabel,
              ...(upd.quality ? { quality: upd.quality } : {}),
              ...(upd.resolvedResolution ? { resolvedResolution: upd.resolvedResolution } : {}),
              ...(upd.resolvedCodec ? { resolvedCodec: upd.resolvedCodec } : {}),
              ...(typeof upd.loadedBytes === 'number' ? { loadedBytes: upd.loadedBytes } : {}),
              ...(typeof upd.totalBytes === 'number' ? { totalBytes: upd.totalBytes } : {}),
              ...(typeof upd.speedMbps === 'number' ? { speedMbps: upd.speedMbps } : {}),
            });
          },
        });

        triggerBrowserSave(result.blob, `${epPad}.mp4`);

        updateTask(task.taskId, {
          status: 'completed',
          stageLabel:
            result.usedGpu && result.gpuFps
              ? `រួចរាល់ · GPU H.264 (${result.gpuFps} fps)`
              : taskCodec === 'h264'
              ? 'រួចរាល់ · H.264'
              : 'បានសម្រេច',
          quality: result.definition || task.quality,
          resolvedResolution: result.resolution || undefined,
          resolvedCodec: result.resolvedCodec,
          progress: 100,
          loadedBytes: result.blob.size,
          totalBytes: result.blob.size,
        });
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          updateTask(task.taskId, { status: 'cancelled', stageLabel: 'បានបោះបង់' });
        } else {
          updateTask(task.taskId, {
            status: 'error',
            stageLabel: 'បរាជ័យ',
            error: err instanceof Error ? err.message : 'ការទាញយកបរាជ័យ',
          });
        }
      } finally {
        abortControllersRef.current.delete(task.taskId);
        taskJobIdsRef.current.delete(task.taskId);
      }
    },
    [updateTask]
  );

  // Concurrent queue scheduler
  useEffect(() => {
    const queued = tasks.filter(
      (t) => t.status === 'queued' && !runningTaskIdsRef.current.has(t.taskId)
    );
    if (queued.length === 0) return;

    while (activeWorkersRef.current < batchConcurrency && queued.length > 0) {
      const nextTask = queued.shift();
      if (!nextTask) break;
      runningTaskIdsRef.current.add(nextTask.taskId);
      activeWorkersRef.current += 1;
      executeTask(nextTask).finally(() => {
        runningTaskIdsRef.current.delete(nextTask.taskId);
        activeWorkersRef.current = Math.max(0, activeWorkersRef.current - 1);
        setQueueTick((n) => n + 1);
      });
    }
  }, [tasks, queueTick, batchConcurrency, executeTask]);

  const queueEpisodes = useCallback(
    (episodes: DramaEpisode[], qualityOverride?: VideoQuality) => {
      if (!selectedDrama || episodes.length === 0) return;
      const q = qualityOverride || quality;
      const ordered = [...episodes].sort((a, b) => a.number - b.number);
      const newTasks: DownloadTask[] = ordered.map((ep) => ({
        taskId: `${ep.id}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        seriesId: selectedDrama.id,
        seriesTitle: selectedDrama.title,
        episodeId: ep.id,
        episodeNumber: ep.number,
        episodeTitle: ep.title,
        quality: q,
        codec,
        threads,
        status: 'queued',
        progress: 0,
        loadedBytes: 0,
        totalBytes: 0,
        speedMbps: 0,
        createdAt: Date.now(),
      }));

      setTasks((prev) => [...prev, ...newTasks]);
      setIsQueueOpen(true);
    },
    [selectedDrama, quality, codec, threads]
  );

  const downloadBuiltZip = useCallback(async (readyJob: ZipJobProgress) => {
    if (!readyJob.downloadUrl) return;
    const controller = new AbortController();
    zipAbortRef.current = controller;

    setZipJob((prev) =>
      prev && prev.jobId === readyJob.jobId
        ? { ...prev, status: 'transferring', downloadedBytes: 0, error: undefined }
        : { ...readyJob, status: 'transferring', downloadedBytes: 0, error: undefined }
    );

    const startedAt = Date.now();
    const total = readyJob.totalBytes || 0;
    const CHUNK_SIZE = 8 * 1024 * 1024;

    try {
      if (total > CHUNK_SIZE) {
        const numChunks = Math.ceil(total / CHUNK_SIZE);
        const parts: ArrayBuffer[] = new Array(numChunks);
        let received = 0;
        let nextIdx = 0;

        const worker = async () => {
          let lastChunkTick = 0;
          while (true) {
            if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
            const idx = nextIdx++;
            if (idx >= numChunks) break;
            const start = idx * CHUNK_SIZE;
            const end = Math.min(total - 1, (idx + 1) * CHUNK_SIZE - 1);

            let res: Response | null = null;
            for (let attempt = 0; attempt < 4; attempt++) {
              res = await fetch(readyJob.downloadUrl!, {
                credentials: 'same-origin',
                headers: { Range: `bytes=${start}-${end}` },
                signal: controller.signal,
              });
              if (res.ok || res.status === 206) break;
              const backoff = res.status === 429 ? 1500 * (attempt + 1) : 400 * (attempt + 1);
              await new Promise((r) => setTimeout(r, backoff));
            }

            if (!res || (!res.ok && res.status !== 206)) {
              throw new Error(`មិនអាចទាញយកផ្នែក ZIP បានទេ (HTTP ${res?.status || 'ERR'})`);
            }

            const ctype = (res.headers.get('content-type') || '').toLowerCase();
            if (ctype.includes('text/html')) {
              throw new Error('ការភ្ជាប់ត្រូវបានរំខានដោយ Proxy HTML។ សូមសាកល្បងម្ដងទៀត ឬបំបែកភាគ ZIP។');
            }

            const buf = await res.arrayBuffer();
            parts[idx] = buf;
            received += buf.byteLength;

            const now = Date.now();
            if (now - lastChunkTick >= 180 || received >= total) {
              lastChunkTick = now;
              const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
              const mbps = Number((((received * 8) / 1_000_000) / elapsedSec).toFixed(2));
              setZipJob((prev) =>
                prev && prev.jobId === readyJob.jobId
                  ? { ...prev, status: 'transferring', downloadedBytes: received, speedMbps: mbps }
                  : prev
              );
            }
          }
        };

        await Promise.all(Array.from({ length: Math.min(2, numChunks) }, () => worker()));
        const blob = new Blob(parts, { type: 'application/zip' });
        triggerBrowserSave(blob, readyJob.filename);
      } else {
        const res = await fetch(readyJob.downloadUrl, {
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`មិនអាចទាញយក ZIP បានទេ (HTTP ${res.status})`);
        }
        const ctype = (res.headers.get('content-type') || '').toLowerCase();
        if (ctype.includes('text/html')) {
          throw new Error('មិនអាចទាញយក ZIP ដោយផ្ទាល់បានទេ (ទទួលបាន HTML ជំនួស ZIP)។');
        }

        const reader = res.body?.getReader();
        if (!reader) {
          const blob = await res.blob();
          triggerBrowserSave(blob, readyJob.filename);
        } else {
          const chunks: BlobPart[] = [];
          let received = 0;
          let lastStreamTick = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              const now = Date.now();
              if (now - lastStreamTick >= 180) {
                lastStreamTick = now;
                const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
                const mbps = Number((((received * 8) / 1_000_000) / elapsedSec).toFixed(2));
                setZipJob((prev) =>
                  prev && prev.jobId === readyJob.jobId
                    ? { ...prev, status: 'transferring', downloadedBytes: received, speedMbps: mbps }
                    : prev
                );
              }
            }
          }
          const blob = new Blob(chunks, { type: 'application/zip' });
          triggerBrowserSave(blob, readyJob.filename);
        }
      }

      setZipJob((prev) =>
        prev && prev.jobId === readyJob.jobId
          ? { ...prev, status: 'downloaded', downloadedBytes: readyJob.totalBytes }
          : prev
      );
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setZipJob((prev) =>
          prev && prev.jobId === readyJob.jobId ? { ...prev, status: 'cancelled' } : prev
        );
      } else {
        setZipJob((prev) =>
          prev && prev.jobId === readyJob.jobId
            ? {
                ...prev,
                status: 'error',
                error: err instanceof Error ? err.message : 'ការទាញយក ZIP មកឧបករណ៍បរាជ័យ។',
              }
            : prev
        );
      }
    } finally {
      if (zipAbortRef.current === controller) {
        zipAbortRef.current = null;
      }
    }
  }, []);

  const handleDownloadZip = useCallback(
    async (
      episodes: DramaEpisode[],
      splitSize: number | 'all' = 'all',
      includePoster = true
    ) => {
      if (!selectedDrama || episodes.length === 0) return;
      const ordered = [...episodes].sort((a, b) => a.number - b.number);
      setResolveError(null);
      zipCancelledRef.current = false;

      const useGpuZip = codec === 'h264' && (await canUseGpuH264Transcode());
      const effectiveSplit =
        useGpuZip && splitSize === 'all' && ordered.length > 35 ? 30 : splitSize;

      const groups: DramaEpisode[][] =
        effectiveSplit === 'all'
          ? [ordered]
          : Array.from({ length: Math.ceil(ordered.length / effectiveSplit) }, (_, i) =>
              ordered.slice(i * effectiveSplit, (i + 1) * effectiveSplit)
            );

      for (let gIdx = 0; gIdx < groups.length; gIdx++) {
        if (zipCancelledRef.current) break;
        const group = groups[gIdx];
        const partLabel =
          groups.length > 1 ? `ផ្នែក ${gIdx + 1}/${groups.length}` : undefined;

        if (useGpuZip) {
          const controller = new AbortController();
          zipAbortRef.current = controller;
          const localJobId = `gpu_${Date.now()}_${gIdx}`;
          const firstEp = group[0].number;
          const lastEp = group[group.length - 1].number;
          const cleanTitle =
            selectedDrama.title.replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 120) ||
            'Hongguo_Drama';
          const filename = `${cleanTitle}_Ep${firstEp}-${lastEp}.zip`;

          setZipJob({
            jobId: localJobId,
            seriesTitle: selectedDrama.title,
            quality: selectedDrama.maxDefinition || quality,
            codec: 'h264',
            status: 'building',
            completedCount: 0,
            totalCount: group.length,
            failedCount: 0,
            currentEpisode: firstEp,
            totalBytes: 0,
            speedMbps: 0,
            filename,
            partLabel: partLabel ? `${partLabel} · GPU 10x` : 'GPU 10x H.264',
          });

          try {
            const built = await buildGpuTurboZipBlob({
              seriesTitle: selectedDrama.title,
              episodes: group,
              quality,
              threads,
              coverUrl: includePoster && gIdx === 0 ? selectedDrama.coverUrl : undefined,
              signal: controller.signal,
              onProgress: (info) => {
                setZipJob((prev) =>
                  prev && prev.jobId === localJobId
                    ? {
                        ...prev,
                        completedCount: info.completedCount,
                        failedCount: info.failedCount,
                        currentEpisode: info.currentEpisode,
                        totalBytes: info.totalBytes,
                        speedMbps: info.speedMbps,
                        quality: info.definition || prev.quality,
                      }
                    : prev
                );
              },
            });

            if (zipCancelledRef.current) break;
            triggerBrowserSave(built.blob, filename);
            setZipJob((prev) =>
              prev && prev.jobId === localJobId
                ? {
                    ...prev,
                    status: 'downloaded',
                    completedCount: built.completedCount,
                    failedCount: built.failedCount,
                    totalBytes: built.totalBytes,
                    downloadedBytes: built.totalBytes,
                  }
                : prev
            );
            if (gIdx < groups.length - 1 && !zipCancelledRef.current) {
              await new Promise((r) => setTimeout(r, 300));
            }
            continue;
          } catch (err) {
            if ((err as Error)?.name === 'AbortError' || zipCancelledRef.current) {
              setZipJob((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
              break;
            }
            setResolveError(err instanceof Error ? err.message : 'ការខ្ចប់ ZIP បរាជ័យ។');
            setZipJob((prev) =>
              prev
                ? {
                    ...prev,
                    status: 'error',
                    error: err instanceof Error ? err.message : 'ការខ្ចប់ ZIP បរាជ័យ។',
                  }
                : null
            );
            break;
          } finally {
            if (zipAbortRef.current === controller) {
              zipAbortRef.current = null;
            }
          }
        }

        try {
          const data = await fetchJsonWithRetry<{ job?: ZipJobProgress }>('/api/hongguo/zip-jobs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              seriesTitle: selectedDrama.title,
              quality,
              codec,
              maxDefinition: selectedDrama.maxDefinition,
              threads,
              coverUrl: includePoster && gIdx === 0 ? selectedDrama.coverUrl : undefined,
              episodes: group.map((e) => ({ id: e.id, number: e.number })),
            }),
            maxRetries: 2,
            fallbackError: 'មិនអាចបង្កើតឯកសារ ZIP បានទេ។',
          });
          if (!data?.job) {
            throw new Error('មិនអាចបង្កើតឯកសារ ZIP បានទេ។');
          }

          let currentJob: ZipJobProgress = { ...data.job, partLabel };
          setZipJob(currentJob);
          let zipPollDelay = 2000;

          while (currentJob.status === 'building') {
            if (zipCancelledRef.current) break;
            await new Promise((r) => setTimeout(r, zipPollDelay));
            const pollRes = await fetch(
              `/api/hongguo/zip-jobs/${encodeURIComponent(currentJob.jobId)}`
            );
            if (pollRes.status === 429) {
              zipPollDelay = Math.min(8000, zipPollDelay + 2000);
              continue;
            }
            const { data: pollData } = await parseJsonSafe<{ job?: ZipJobProgress }>(pollRes);
            if (pollRes.ok && pollData?.job) {
              currentJob = { ...pollData.job, partLabel };
              setZipJob(currentJob);
              zipPollDelay = 2000;
            }
          }

          if (zipCancelledRef.current || currentJob.status !== 'ready') {
            if (currentJob.status === 'error') {
              setResolveError(currentJob.error || 'ការខ្ចប់ ZIP បរាជ័យ។');
              break;
            }
            continue;
          }

          await downloadBuiltZip(currentJob);
          if (gIdx < groups.length - 1 && !zipCancelledRef.current) {
            await new Promise((r) => setTimeout(r, 300));
          }
        } catch (err) {
          setResolveError(err instanceof Error ? err.message : 'ការទាញយក ZIP បរាជ័យ។');
          break;
        }
      }
    },
    [selectedDrama, quality, codec, threads, downloadBuiltZip]
  );

  const handleCancelZipJob = useCallback(async () => {
    zipCancelledRef.current = true;
    zipAbortRef.current?.abort();
    if (!zipJob) return;
    const jobId = zipJob.jobId;
    setZipJob((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
    if (!jobId.startsWith('gpu_')) {
      await fetch(`/api/hongguo/zip-jobs/${encodeURIComponent(jobId)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  }, [zipJob]);

  const cancelTask = useCallback(
    (taskId: string) => {
      const ctrl = abortControllersRef.current.get(taskId);
      const serverJobId = taskJobIdsRef.current.get(taskId);
      if (serverJobId) {
        fetch(`/api/hongguo/episodes/prepare/${encodeURIComponent(serverJobId)}`, {
          method: 'DELETE',
        }).catch(() => {});
      }
      if (ctrl) {
        ctrl.abort();
      } else {
        updateTask(taskId, { status: 'cancelled' });
      }
    },
    [updateTask]
  );

  const retryTask = useCallback(
    (taskId: string) => {
      updateTask(taskId, { status: 'queued', progress: 0, error: undefined });
    },
    [updateTask]
  );

  const clearFinished = useCallback(() => {
    setTasks((prev) =>
      prev.filter(
        (t) =>
          t.status === 'queued' ||
          t.status === 'resolving' ||
          t.status === 'downloading' ||
          t.status === 'decrypting'
      )
    );
  }, []);

  const downloadingKey = useMemo(() => {
    const ids: string[] = [];
    for (const t of tasks) {
      if (
        t.status === 'queued' ||
        t.status === 'resolving' ||
        t.status === 'downloading' ||
        t.status === 'decrypting'
      ) {
        ids.push(t.episodeId);
      }
    }
    return ids.join(',');
  }, [tasks]);

  const downloadingIds = useMemo(
    () => new Set<string>(downloadingKey ? downloadingKey.split(',') : []),
    [downloadingKey]
  );

  const completedKey = useMemo(() => {
    const ids: string[] = [];
    for (const t of tasks) {
      if (t.status === 'completed') ids.push(t.episodeId);
    }
    return ids.join(',');
  }, [tasks]);

  const completedIds = useMemo(
    () => new Set<string>(completedKey ? completedKey.split(',') : []),
    [completedKey]
  );

  const activeQueueCount = useMemo(
    () =>
      tasks.filter(
        (t) =>
          t.status === 'queued' ||
          t.status === 'resolving' ||
          t.status === 'downloading' ||
          t.status === 'decrypting'
      ).length,
    [tasks]
  );

  const handleGoHome = useCallback(() => {
    setSelectedDrama(null);
    setResolveError(null);
    setPreviewEpisode(null);
  }, []);

  const scrollToSection = (id: string) => {
    if (id === 'top') {
      handleGoHome();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setSelectedDrama(null);
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div id="top" className="min-h-screen bg-[#0B0D12] text-[#F4F5F7]">
      <TopBar
        activeQueueCount={activeQueueCount}
        hasSelectedDrama={Boolean(selectedDrama)}
        onGoHome={handleGoHome}
        onScrollTo={scrollToSection}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenQueue={() => setIsQueueOpen(true)}
        onPrimaryAction={() => {
          if (selectedDrama && selectedDrama.episodes.length > 0) {
            queueEpisodes(selectedDrama.episodes);
          } else {
            setIsQueueOpen(true);
          }
        }}
      />

      <main>
        <LinkResolverHero
          linkInput={linkInput}
          onLinkInputChange={setLinkInput}
          onResolveLink={resolveDrama}
          isResolving={isResolvingDrama}
          errorMsg={resolveError}
          sampleDramaIds={sampleDramaIds}
        />

        <RecommendationsGrid
          sections={sections}
          isLoading={loadingRecs}
          onRefresh={() => loadRecommendations(true)}
          onSelectDrama={handleSelectRecommended}
          selectedDramaId={selectedDrama?.id}
        />
      </main>

      <footer className="border-t border-white/8 bg-[#0B0D12] py-6">
        <div className="mx-auto flex max-w-[1320px] flex-col items-center justify-between gap-3 px-4 text-xs text-slate-400 sm:flex-row sm:px-6 lg:px-8">
          <span>Hongguo Downloader Pro · Full HD Stream Downloader</span>
          <span>ប្រើប្រាស់សម្រាប់រក្សាទុក និងទស្សនាផ្ទាល់ខ្លួន</span>
        </div>
      </footer>

      <DramaDetailPanel
        drama={selectedDrama}
        isLoading={isResolvingDrama}
        quality={quality}
        codec={codec}
        onQualityChange={setQuality}
        onBackHome={handleGoHome}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onQueueEpisodes={(eps) => queueEpisodes(eps)}
        onDownloadZip={handleDownloadZip}
        zipJob={zipJob}
        onRedownloadZip={downloadBuiltZip}
        onCancelZipJob={handleCancelZipJob}
        onPreviewEpisode={(ep) => setPreviewEpisode(ep)}
        downloadingIds={downloadingIds}
        completedIds={completedIds}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        quality={quality}
        onQualityChange={setQuality}
        codec={codec}
        onCodecChange={setCodec}
        threads={threads}
        onThreadsChange={setThreads}
        batchConcurrency={batchConcurrency}
        onBatchConcurrencyChange={setBatchConcurrency}
        measuredMbps={measuredMbps}
        isProbingSpeed={isProbingSpeed}
        onRunSpeedProbe={runSpeedProbe}
      />

      <DownloadQueueDrawer
        isOpen={isQueueOpen}
        onClose={() => setIsQueueOpen(false)}
        tasks={tasks}
        onCancelTask={cancelTask}
        onRetryTask={retryTask}
        onClearFinished={clearFinished}
      />

      <VideoPreviewModal
        episode={previewEpisode}
        seriesTitle={selectedDrama?.title || ''}
        quality={quality}
        codec={codec}
        threads={threads}
        onClose={() => setPreviewEpisode(null)}
        onDownloadEpisode={(ep, q) => {
          setPreviewEpisode(null);
          queueEpisodes([ep], q);
        }}
      />
    </div>
  );
}
