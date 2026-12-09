import { Zip, ZipPassThrough } from 'fflate';
import type { DramaEpisode, ThreadMode, VideoCodec, VideoQuality } from '../types/hongguo.ts';
import { fetchJsonWithRetry, parseJsonSafe } from './http.ts';
import {
  canUseGpuH264Transcode,
  markGpuTranscodeUnsupported,
  transcodeMp4ToH264WithGpu,
} from './webcodecsTranscoder.ts';

interface ServerPrepJob {
  jobId: string;
  status: 'downloading' | 'enhancing' | 'ready' | 'error' | 'cancelled';
  progress: number;
  totalBytes: number;
  speedMbps: number;
  definition: string;
  resolution: string;
  resolvedCodec?: string;
  error?: string;
}

export interface EpisodeProgressUpdate {
  status: 'resolving' | 'decrypting' | 'downloading';
  progress: number;
  stageLabel: string;
  quality?: VideoQuality;
  resolvedResolution?: string;
  resolvedCodec?: string;
  loadedBytes?: number;
  totalBytes?: number;
  speedMbps?: number;
}

export interface EpisodeDownloadResult {
  blob: Blob;
  definition: string;
  resolution: string;
  resolvedCodec: string;
  usedGpu: boolean;
  gpuFps?: number;
}

const RANGE_CHUNK_BYTES = 6 * 1024 * 1024;

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchFileChunked(
  fileUrl: string,
  totalBytes: number,
  signal: AbortSignal | undefined,
  onTransferProgress?: (loaded: number, total: number, speedMbps: number) => void
): Promise<ArrayBuffer> {
  const startedAt = Date.now();

  if (totalBytes > RANGE_CHUNK_BYTES) {
    const numChunks = Math.ceil(totalBytes / RANGE_CHUNK_BYTES);
    const parts: ArrayBuffer[] = new Array(numChunks);
    let received = 0;
    let nextIdx = 0;

    const worker = async () => {
      let lastTick = 0;
      while (true) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const idx = nextIdx++;
        if (idx >= numChunks) break;
        const start = idx * RANGE_CHUNK_BYTES;
        const end = Math.min(totalBytes - 1, (idx + 1) * RANGE_CHUNK_BYTES - 1);

        let chunkRes: Response | null = null;
        for (let attempt = 0; attempt < 4; attempt++) {
          chunkRes = await fetch(fileUrl, {
            credentials: 'same-origin',
            headers: { Range: `bytes=${start}-${end}` },
            signal,
          });
          if (chunkRes.ok || chunkRes.status === 206) break;
          const waitMs = chunkRes.status === 429 ? 1500 * (attempt + 1) : 450 * (attempt + 1);
          await sleepWithAbort(waitMs, signal);
        }

        if (!chunkRes || (!chunkRes.ok && chunkRes.status !== 206)) {
          throw new Error(`ការទាញយកផ្នែកវីដេអូបរាជ័យ (HTTP ${chunkRes?.status || 'ERR'})`);
        }

        const ctype = (chunkRes.headers.get('content-type') || '').toLowerCase();
        if (ctype.includes('text/html')) {
          throw new Error('ការភ្ជាប់ត្រូវបានរំខានដោយ Proxy។ សូមសាកល្បងម្ដងទៀត។');
        }

        const buf = await chunkRes.arrayBuffer();
        parts[idx] = buf;
        received += buf.byteLength;

        const now = Date.now();
        if (onTransferProgress && (now - lastTick >= 150 || received >= totalBytes)) {
          lastTick = now;
          const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
          const liveMbps = Number((((received * 8) / 1_000_000) / elapsedSec).toFixed(2));
          onTransferProgress(received, totalBytes, liveMbps);
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(2, numChunks) }, () => worker()));

    const combined = new Uint8Array(received);
    let offset = 0;
    for (const part of parts) {
      combined.set(new Uint8Array(part), offset);
      offset += part.byteLength;
    }
    return combined.buffer;
  }

  let singleRes: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    singleRes = await fetch(fileUrl, { credentials: 'same-origin', signal });
    if (singleRes.ok) break;
    await sleepWithAbort(500 * (attempt + 1), signal);
  }

  if (!singleRes || !singleRes.ok) {
    throw new Error(`ការទាញយកវីដេអូបរាជ័យ (HTTP ${singleRes?.status || 'ERR'})`);
  }
  const ctype = (singleRes.headers.get('content-type') || '').toLowerCase();
  if (ctype.includes('text/html')) {
    throw new Error('ការភ្ជាប់ត្រូវបានរំខានដោយ Proxy។ សូមសាកល្បងម្ដងទៀត។');
  }
  const buf = await singleRes.arrayBuffer();
  const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
  const liveMbps = Number((((buf.byteLength * 8) / 1_000_000) / elapsedSec).toFixed(2));
  onTransferProgress?.(buf.byteLength, buf.byteLength, liveMbps);
  return buf;
}

/**
 * Single-shot turbo fetch for decrypted original MP4 (eliminates prepare/poll/delete round-trips).
 * Automatically returns null if file exceeds 26 MiB (202) or proxy interrupts, falling back to chunked prepare.
 */
async function tryFetchFastOriginalDirect(params: {
  episodeId: string;
  quality: VideoQuality;
  threads: ThreadMode;
  signal?: AbortSignal;
  onTransferProgress?: (
    loaded: number,
    total: number,
    speedMbps: number,
    meta: { definition: string; resolution: string }
  ) => void;
}): Promise<{
  buffer: ArrayBuffer;
  definition: string;
  resolution: string;
  resolvedCodec: string;
  speedMbps: number;
} | null> {
  const { episodeId, quality, threads, signal, onTransferProgress } = params;
  const qs = new URLSearchParams({
    episodeId,
    quality,
    threads: String(threads),
  });

  try {
    const startedAt = Date.now();
    const res = await fetch(`/api/hongguo/episodes/fast-original?${qs.toString()}`, {
      credentials: 'same-origin',
      signal,
    });

    // > 26 MiB or server asked to use chunked prepare job (cache is already hot!)
    if (res.status === 202) {
      return null;
    }

    if (!res.ok) {
      return null;
    }

    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (!ctype.includes('video/mp4') && !ctype.includes('application/octet-stream')) {
      return null;
    }

    const totalBytes = Number(res.headers.get('content-length') || '0');
    const definition = res.headers.get('x-video-definition') || quality;
    const resolution = res.headers.get('x-video-resolution') || '';
    const resolvedCodec = res.headers.get('x-video-codec') || 'hevc';

    const reader = res.body?.getReader();
    if (!reader) {
      const buffer = await res.arrayBuffer();
      const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
      const speedMbps = Number((((buffer.byteLength * 8) / 1_000_000) / elapsedSec).toFixed(2));
      onTransferProgress?.(buffer.byteLength, buffer.byteLength, speedMbps, {
        definition,
        resolution,
      });
      return { buffer, definition, resolution, resolvedCodec, speedMbps };
    }

    const chunks: Uint8Array[] = [];
    let received = 0;
    let lastTick = 0;

    while (true) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        received += value.byteLength;
        const now = Date.now();
        if (onTransferProgress && (now - lastTick >= 100 || (totalBytes > 0 && received >= totalBytes))) {
          lastTick = now;
          const elapsedSec = Math.max(0.08, (now - startedAt) / 1000);
          const speedMbps = Number((((received * 8) / 1_000_000) / elapsedSec).toFixed(2));
          onTransferProgress(received, totalBytes || received, speedMbps, {
            definition,
            resolution,
          });
        }
      }
    }

    const combined = new Uint8Array(received);
    let offset = 0;
    for (const c of chunks) {
      combined.set(c, offset);
      offset += c.byteLength;
    }
    const elapsedSec = Math.max(0.08, (Date.now() - startedAt) / 1000);
    const speedMbps = Number((((received * 8) / 1_000_000) / elapsedSec).toFixed(2));
    onTransferProgress?.(received, received, speedMbps, { definition, resolution });

    return {
      buffer: combined.buffer,
      definition,
      resolution,
      resolvedCodec,
      speedMbps,
    };
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' || signal?.aborted) {
      throw err;
    }
    return null;
  }
}

async function prepareAndFetchFromServer(params: {
  episodeId: string;
  quality: VideoQuality;
  threads: ThreadMode;
  serverCodec: VideoCodec;
  filename: string;
  signal?: AbortSignal;
  onJobId?: (jobId: string | null) => void;
  onServerProgress?: (job: ServerPrepJob) => void;
  onTransferProgress?: (loaded: number, total: number, speedMbps: number) => void;
}): Promise<{ buffer: ArrayBuffer; job: ServerPrepJob }> {
  const {
    episodeId,
    quality,
    threads,
    serverCodec,
    filename,
    signal,
    onJobId,
    onServerProgress,
    onTransferProgress,
  } = params;

  let serverJobId: string | null = null;

  try {
    const startData = await fetchJsonWithRetry<{ job?: ServerPrepJob }>(
      '/api/hongguo/episodes/prepare',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episodeId,
          quality,
          threads,
          codec: serverCodec,
          filename,
        }),
        signal,
        maxRetries: 2,
        fallbackError: 'មិនអាចចាប់ផ្ដើមរៀបចំវីដេអូបានទេ',
      }
    );

    if (!startData?.job?.jobId) {
      throw new Error('មិនអាចចាប់ផ្ដើមរៀបចំវីដេអូបានទេ');
    }

    let job = startData.job;
    serverJobId = job.jobId;
    onJobId?.(serverJobId);

    let pollDelay = serverCodec === 'original' ? 350 : 850;
    while (job.status === 'downloading' || job.status === 'enhancing') {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      onServerProgress?.(job);
      await sleepWithAbort(pollDelay, signal);

      const pollRes = await fetch(
        `/api/hongguo/episodes/prepare/${encodeURIComponent(serverJobId)}`,
        { signal }
      );
      if (pollRes.status === 429 || pollRes.status === 503) {
        pollDelay = Math.min(4000, pollDelay + 700);
        continue;
      }
      const { data: pollData } = await parseJsonSafe<{ job?: ServerPrepJob; error?: string }>(
        pollRes
      );
      if (!pollRes.ok || !pollData?.job) {
        throw new Error(pollData?.error || `ការរៀបចំវីដេអូបរាជ័យ (HTTP ${pollRes.status})`);
      }
      job = pollData.job;
      pollDelay = serverCodec === 'original' ? 350 : 850;
    }

    if (job.status === 'cancelled') {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (job.status !== 'ready') {
      throw new Error(job.error || 'ការរៀបចំវីដេអូបរាជ័យ');
    }

    const fileUrl = `/api/hongguo/episodes/prepare/${encodeURIComponent(serverJobId)}/file`;
    const buffer = await fetchFileChunked(fileUrl, job.totalBytes || 0, signal, onTransferProgress);
    return { buffer, job };
  } finally {
    onJobId?.(null);
    if (serverJobId) {
      fetch(`/api/hongguo/episodes/prepare/${encodeURIComponent(serverJobId)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  }
}

async function fetchOriginalDecryptedMp4(params: {
  episodeId: string;
  epPad: string;
  quality: VideoQuality;
  threads: ThreadMode;
  signal?: AbortSignal;
  onJobId?: (jobId: string | null) => void;
  onProgress?: (update: EpisodeProgressUpdate) => void;
  isForGpu: boolean;
}): Promise<{
  buffer: ArrayBuffer;
  definition: string;
  resolution: string;
  resolvedCodec: string;
  speedMbps: number;
}> {
  const { episodeId, epPad, quality, threads, signal, onJobId, onProgress, isForGpu } = params;

  // 1. Single-shot turbo fetch (zero polling overhead, streams decrypted MP4 directly!)
  const direct = await tryFetchFastOriginalDirect({
    episodeId,
    quality,
    threads,
    signal,
    onTransferProgress: (loaded, total, speedMbps, meta) => {
      const ratio = total > 0 ? loaded / total : 0.5;
      const pct = isForGpu
        ? Math.min(44, 6 + Math.round(ratio * 38))
        : Math.min(99, 10 + Math.round(ratio * 89));
      onProgress?.({
        status: 'downloading',
        progress: pct,
        stageLabel: isForGpu
          ? 'កំពុងទាញយកវីដេអូដើមមក GPU...'
          : 'កំពុងទាញយកវីដេអូមកឧបករណ៍...',
        quality: (meta.definition as VideoQuality) || undefined,
        resolvedResolution: meta.resolution || undefined,
        loadedBytes: loaded,
        totalBytes: total,
        speedMbps,
      });
    },
  });

  if (direct) {
    return direct;
  }

  // 2. Fallback to chunked Range prepare job (for >26 MiB episodes or proxy fallback)
  const { buffer, job } = await prepareAndFetchFromServer({
    episodeId,
    quality,
    threads,
    serverCodec: 'original',
    filename: epPad,
    signal,
    onJobId,
    onServerProgress: (j) => {
      onProgress?.({
        status: 'resolving',
        progress: isForGpu
          ? Math.max(6, Math.min(20, Math.round(j.progress * 0.2)))
          : Math.max(5, Math.min(35, j.progress)),
        stageLabel:
          j.status === 'downloading'
            ? 'កំពុងទាញយកពី Hongguo...'
            : 'កំពុងដោះសោរ MP4...',
        quality: (j.definition as VideoQuality) || undefined,
        resolvedResolution: j.resolution || undefined,
        totalBytes: j.totalBytes || undefined,
      });
    },
    onTransferProgress: (loaded, total, speedMbps) => {
      const ratio = total > 0 ? loaded / total : 0.5;
      const pct = isForGpu
        ? Math.min(45, 20 + Math.round(ratio * 25))
        : Math.min(99, 35 + Math.round(ratio * 64));
      onProgress?.({
        status: 'downloading',
        progress: pct,
        stageLabel: isForGpu
          ? 'កំពុងទាញយកវីដេអូដើមមក GPU...'
          : 'កំពុងទាញយកមកឧបករណ៍...',
        loadedBytes: loaded,
        totalBytes: total,
        speedMbps,
      });
    },
  });

  return {
    buffer,
    definition: job.definition || quality,
    resolution: job.resolution || '',
    resolvedCodec: job.resolvedCodec || 'hevc',
    speedMbps: job.speedMbps || 0,
  };
}

/**
 * Downloads an episode with Hardware GPU WebCodecs H.264 Full HD acceleration
 * (Android MediaCodec / Apple VideoToolbox / PC NVENC/QSV) + single-shot fast decrypt
 * + parallel download/convert pipeline, with automatic fallback to server FFmpeg H.264.
 */
export async function downloadEpisodeOptimized(params: {
  episodeId: string;
  episodeNumber: number;
  quality: VideoQuality;
  threads: ThreadMode;
  codec: VideoCodec;
  signal?: AbortSignal;
  onJobId?: (jobId: string | null) => void;
  onProgress?: (update: EpisodeProgressUpdate) => void;
}): Promise<EpisodeDownloadResult> {
  const { episodeId, episodeNumber, quality, threads, codec, signal, onJobId, onProgress } = params;
  const epPad = String(episodeNumber).padStart(3, '0');

  // 1. Original (no re-encode) path
  if (codec === 'original') {
    const orig = await fetchOriginalDecryptedMp4({
      episodeId,
      epPad,
      quality,
      threads,
      signal,
      onJobId,
      onProgress,
      isForGpu: false,
    });

    return {
      blob: new Blob([orig.buffer], { type: 'video/mp4' }),
      definition: orig.definition,
      resolution: orig.resolution,
      resolvedCodec: orig.resolvedCodec,
      usedGpu: false,
    };
  }

  // 2. H.264 Full HD: Hardware GPU WebCodecs path FIRST!
  const gpuSupported = await canUseGpuH264Transcode();
  if (gpuSupported) {
    try {
      onProgress?.({
        status: 'resolving',
        progress: 5,
        stageLabel: 'កំពុងទាញយក & ដោះសោរលឿន (GPU 10x)...',
      });

      const orig = await fetchOriginalDecryptedMp4({
        episodeId,
        epPad,
        quality,
        threads,
        signal,
        onJobId,
        onProgress,
        isForGpu: true,
      });

      onProgress?.({
        status: 'decrypting',
        progress: 46,
        stageLabel: 'កំពុងបំប្លែង GPU · H.264 (0%)',
        quality: (orig.definition as VideoQuality) || quality,
        resolvedResolution: orig.resolution || undefined,
        resolvedCodec: 'h264',
        loadedBytes: 0,
        totalBytes: Math.round(orig.buffer.byteLength * 1.65),
        speedMbps: orig.speedMbps,
      });

      const gpuResult = await transcodeMp4ToH264WithGpu(orig.buffer, {
        signal,
        onWaitingForGpu: () => {
          onProgress?.({
            status: 'decrypting',
            progress: 45,
            stageLabel: 'ដោនរួចរាល់ · រង់ចាំបំប្លែង H.264...',
            quality: (orig.definition as VideoQuality) || quality,
            resolvedResolution: orig.resolution || undefined,
            resolvedCodec: 'h264',
            loadedBytes: orig.buffer.byteLength,
            totalBytes: orig.buffer.byteLength,
          });
        },
        onProgress: (p) => {
          const overall = Math.min(99, 46 + Math.round((p.pct / 100) * 53));
          onProgress?.({
            status: 'decrypting',
            progress: overall,
            stageLabel: `កំពុងបំប្លែង GPU · H.264 (${p.pct}%${p.fps > 0 ? ` · ${p.fps} fps` : ''})`,
            quality: (orig.definition as VideoQuality) || quality,
            resolvedResolution: `${p.width}x${p.height}`,
            resolvedCodec: 'h264',
            loadedBytes: p.encodedBytes,
            totalBytes: p.estimatedTotalBytes,
          });
        },
      });

      return {
        blob: gpuResult.blob,
        definition: orig.definition,
        resolution: `${gpuResult.width}x${gpuResult.height}`,
        resolvedCodec: 'h264',
        usedGpu: true,
        gpuFps: gpuResult.fps,
      };
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || signal?.aborted) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : '';
      if (
        msg.includes('GPU_HEVC_DECODE_UNSUPPORTED') ||
        msg.includes('GPU_H264_ENCODE_UNSUPPORTED')
      ) {
        markGpuTranscodeUnsupported();
      }
      // Seamlessly fall back to server-side FFmpeg H.264 Full HD
      onProgress?.({
        status: 'resolving',
        progress: 8,
        stageLabel: 'កំពុងប្ដូរទៅម៉ាស៊ីនមេ H.264 Full HD...',
      });
    }
  }

  // 3. Bulletproof Server-Side FFmpeg H.264 Full HD fallback
  const { buffer, job } = await prepareAndFetchFromServer({
    episodeId,
    quality,
    threads,
    serverCodec: 'h264',
    filename: epPad,
    signal,
    onJobId,
    onServerProgress: (j) => {
      if (j.status === 'downloading') {
        onProgress?.({
          status: 'resolving',
          progress: Math.max(6, Math.min(18, j.progress)),
          stageLabel: 'កំពុងទាញយកវីដេអូពី Hongguo...',
          quality: (j.definition as VideoQuality) || undefined,
          resolvedResolution: j.resolution || undefined,
          totalBytes: j.totalBytes || undefined,
        });
      } else {
        const encodePct = Math.max(1, Math.min(99, Math.round(((j.progress - 20) / 78) * 100)));
        const overallPct = Math.max(18, Math.min(74, 18 + Math.round((encodePct / 100) * 56)));
        const estLoaded = j.totalBytes > 0 ? Math.round((encodePct / 100) * j.totalBytes) : 0;
        onProgress?.({
          status: 'decrypting',
          progress: overallPct,
          stageLabel: `កំពុងបំប្លែង H.264 Full HD (${encodePct}%)`,
          quality: (j.definition as VideoQuality) || undefined,
          resolvedResolution: j.resolution || undefined,
          resolvedCodec: 'h264',
          loadedBytes: estLoaded,
          totalBytes: j.totalBytes || undefined,
        });
      }
    },
    onTransferProgress: (loaded, total, speedMbps) => {
      const pct = total > 0 ? Math.min(99, 75 + Math.round((loaded / total) * 24)) : 85;
      onProgress?.({
        status: 'downloading',
        progress: pct,
        stageLabel: 'កំពុងទាញយកមកឧបករណ៍...',
        loadedBytes: loaded,
        totalBytes: total,
        speedMbps,
      });
    },
  });

  return {
    blob: new Blob([buffer], { type: 'video/mp4' }),
    definition: job.definition || quality,
    resolution: job.resolution || '',
    resolvedCodec: job.resolvedCodec || 'h264',
    usedGpu: false,
  };
}

/**
 * Builds a sequential Store-mode ZIP archive directly on the user's Hardware GPU
 * with continuous 3-episode download prefetching so the GPU never stalls between episodes!
 */
export async function buildGpuTurboZipBlob(params: {
  seriesTitle: string;
  episodes: DramaEpisode[];
  quality: VideoQuality;
  threads: ThreadMode;
  coverUrl?: string;
  signal?: AbortSignal;
  onProgress: (info: {
    completedCount: number;
    failedCount: number;
    currentEpisode: number;
    totalBytes: number;
    speedMbps: number;
    definition?: string;
  }) => void;
}): Promise<{ blob: Blob; completedCount: number; failedCount: number; totalBytes: number }> {
  const { seriesTitle, episodes, quality, threads, coverUrl, signal, onProgress } = params;

  const folderName =
    seriesTitle.replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 120) || 'Hongguo_Drama';
  const maxEpNum = episodes[episodes.length - 1]?.number || episodes.length;
  const padWidth = Math.max(3, String(maxEpNum).length);

  const zipChunks: BlobPart[] = [];
  let zipError: unknown = null;
  let zipDoneResolve: (() => void) | null = null;
  const zipFinished = new Promise<void>((resolve) => {
    zipDoneResolve = resolve;
  });

  const zip = new Zip((err, data, final) => {
    if (err) {
      zipError = err;
      zipDoneResolve?.();
      return;
    }
    if (data && data.byteLength > 0) {
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      zipChunks.push(copy);
    }
    if (final) {
      zipDoneResolve?.();
    }
  });

  let completedCount = 0;
  let failedCount = 0;
  let totalBytes = 0;
  let detectedDef = '';

  // Continuous sliding-window pipeline (3 in flight): next 2 episodes download while current encodes on GPU
  const WINDOW = 3;
  const inflight = new Map<
    number,
    Promise<{ ep: DramaEpisode; res: EpisodeDownloadResult; speedMbps: number } | null>
  >();

  const launchIndex = (idx: number) => {
    const ep = episodes[idx];
    if (!ep) return;
    const p = (async () => {
      try {
        const t0 = Date.now();
        const res = await downloadEpisodeOptimized({
          episodeId: ep.id,
          episodeNumber: ep.number,
          quality,
          threads,
          codec: 'h264',
          signal,
        });
        const elapsedSec = Math.max(0.1, (Date.now() - t0) / 1000);
        const speedMbps = Number((((res.blob.size * 8) / 1_000_000) / elapsedSec).toFixed(2));
        return { ep, res, speedMbps };
      } catch (err) {
        if (signal?.aborted || (err as Error)?.name === 'AbortError') {
          throw new DOMException('Aborted', 'AbortError');
        }
        return null;
      }
    })();
    inflight.set(idx, p);
  };

  for (let i = 0; i < Math.min(WINDOW, episodes.length); i++) {
    launchIndex(i);
  }

  for (let i = 0; i < episodes.length; i++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const nextLaunch = i + WINDOW;
    if (nextLaunch < episodes.length && !inflight.has(nextLaunch)) {
      launchIndex(nextLaunch);
    }

    const item = await inflight.get(i);
    inflight.delete(i);

    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    if (!item) {
      failedCount += 1;
      continue;
    }

    const { ep, res, speedMbps } = item;
    if (!detectedDef && res.definition) detectedDef = res.definition;

    const epPad = String(ep.number).padStart(padWidth, '0');
    const entry = new ZipPassThrough(`${folderName}/${epPad}.mp4`);
    zip.add(entry);
    const u8 = new Uint8Array(await res.blob.arrayBuffer());
    entry.push(u8, true);

    completedCount += 1;
    totalBytes += u8.byteLength;
    onProgress({
      completedCount,
      failedCount,
      currentEpisode: ep.number,
      totalBytes,
      speedMbps,
      definition: detectedDef,
    });
  }

  if (completedCount === 0) {
    throw new Error('មិនអាចទាញយកភាគណាមួយចូល ZIP បានទេ។ សូមសាកល្បងម្ដងទៀត។');
  }

  if (coverUrl && !signal?.aborted) {
    try {
      const targetUrl = coverUrl.startsWith('/api/proxy/image')
        ? `${coverUrl}&hq=1`
        : `/api/proxy/image?url=${encodeURIComponent(coverUrl)}&hq=1`;
      const posterRes = await fetch(targetUrl, { signal });
      if (posterRes.ok) {
        const ct = (posterRes.headers.get('content-type') || '').toLowerCase();
        if (ct.startsWith('image/')) {
          const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
          const pBytes = new Uint8Array(await posterRes.arrayBuffer());
          const pEntry = new ZipPassThrough(`${folderName}/poster.${ext}`);
          zip.add(pEntry);
          pEntry.push(pBytes, true);
          totalBytes += pBytes.byteLength;
        }
      }
    } catch {
      // non-fatal poster error
    }
  }

  zip.end();
  await zipFinished;
  if (zipError) {
    throw zipError instanceof Error ? zipError : new Error('ZIP archive build failed');
  }

  const blob = new Blob(zipChunks, { type: 'application/zip' });
  return { blob, completedCount, failedCount, totalBytes: blob.size };
}
