import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as archiverNamespace from 'archiver';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  fetchPosterBuffer,
  getDramaDetail,
  getEpisodePlaybackMeta,
  getRecommendations,
  isAllowedImageUrl,
  prepareEpisodeMp4ToFile,
  resolveSeriesIdFromInput,
  searchDramas,
} from './server/hongguo.ts';
import type { ThreadMode, VideoCodec, VideoQuality, ZipJobProgress } from './src/types/hongguo.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseQuality(raw: unknown): VideoQuality {
  const val = String(raw || 'max').trim().toLowerCase();
  if (!val || val === 'auto' || val === 'original' || val === 'max') return 'max';
  if (/^[a-z0-9+_-]{2,16}$/.test(val)) return val;
  return 'max';
}

function parseThreads(raw: unknown): ThreadMode {
  if (raw === 'auto' || raw === undefined || raw === null || raw === '') return 'auto';
  const num = Number(raw);
  if (num === 4 || num === 8 || num === 12 || num === 16) return num;
  return 'auto';
}

function parseCodec(raw: unknown): VideoCodec {
  const val = String(raw || 'h264').trim().toLowerCase();
  if (val === 'original' || val === 'hevc' || val === 'copy') return 'original';
  return 'h264';
}

function sanitizeFilename(raw: string): string {
  return raw.replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 120) || 'hongguo_video';
}

interface InternalZipJob extends ZipJobProgress {
  filePath: string;
  cancelled: boolean;
  expiresAt: number;
  coverUrl?: string;
  targetCodec: VideoCodec;
}

interface InternalEpisodePrepJob {
  jobId: string;
  episodeId: string;
  filename: string;
  quality: VideoQuality;
  codec: VideoCodec;
  resolvedCodec: string;
  definition: string;
  resolution: string;
  status: 'downloading' | 'enhancing' | 'ready' | 'error' | 'cancelled';
  progress: number;
  totalBytes: number;
  speedMbps: number;
  filePath: string;
  abortController: AbortController;
  expiresAt: number;
  error?: string;
}

const zipJobs = new Map<string, InternalZipJob>();
const epPrepJobs = new Map<string, InternalEpisodePrepJob>();

function cleanupZipJob(jobId: string) {
  const job = zipJobs.get(jobId);
  if (!job) return;
  zipJobs.delete(jobId);
  fs.unlink(job.filePath).catch(() => {});
}

function cleanupEpPrepJob(jobId: string) {
  const job = epPrepJobs.get(jobId);
  if (!job) return;
  epPrepJobs.delete(jobId);
  fs.unlink(job.filePath).catch(() => {});
}

setInterval(() => {
  const now = Date.now();
  for (const [id, job] of zipJobs.entries()) {
    if (now > job.expiresAt) {
      cleanupZipJob(id);
    }
  }
  for (const [id, job] of epPrepJobs.entries()) {
    if (now > job.expiresAt) {
      cleanupEpPrepJob(id);
    }
  }
}, 60 * 1000).unref();

async function buildSequentialZipJob(
  job: InternalZipJob,
  episodes: Array<{ id: string; number: number }>,
  threads: ThreadMode
) {
  const tmpBase = path.resolve(os.tmpdir());
  if (!job.filePath.startsWith(tmpBase + path.sep)) {
    job.status = 'error';
    job.error = 'Invalid ZIP path';
    return;
  }

  const tempEpFiles: string[] = [];

  try {
    const ZipArchiveCtor = (
      archiverNamespace as unknown as {
        ZipArchive: new (opts: { store: boolean }) => archiverNamespace.Archiver;
      }
    ).ZipArchive;

    const output = fsSync.createWriteStream(job.filePath);
    const archive = new ZipArchiveCtor({ store: true });

    const archiveDone = new Promise<void>((resolve, reject) => {
      output.on('close', resolve);
      output.on('error', reject);
      archive.on('error', reject);
    });

    archive.pipe(output);

    const maxEpNum = episodes[episodes.length - 1]?.number || episodes.length;
    const padWidth = Math.max(3, String(maxEpNum).length);
    const folderName = sanitizeFilename(job.seriesTitle);
    const baseTimestamp = Date.now() - episodes.length * 2000;

    // Pipeline 2 episodes at a time: while one encodes to H.264 on all CPU cores,
    // the next episode finishes downloading from CDN in parallel.
    const CONCURRENCY = 2;
    const zipThreads: ThreadMode = threads === 'auto' ? 8 : threads;

    const prepareEpisodeWithRetry = async (epId: string) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const destFile = path.resolve(tmpBase, `hg_zip_ep_${crypto.randomUUID()}.mp4`);
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 180_000);
        try {
          const prepared = await prepareEpisodeMp4ToFile(
            epId,
            destFile,
            job.quality,
            zipThreads,
            undefined,
            ac.signal,
            { skipCache: true, targetCodec: job.targetCodec }
          );
          clearTimeout(timer);
          tempEpFiles.push(prepared.filePath);
          return prepared;
        } catch (err) {
          clearTimeout(timer);
          await fs.unlink(destFile).catch(() => {});
          if (job.cancelled || attempt === 1) throw err;
          await new Promise((r) => setTimeout(r, 800));
        }
      }
      throw new Error('Failed to prepare episode');
    };

    for (let i = 0; i < episodes.length; i += CONCURRENCY) {
      if (job.cancelled) {
        archive.abort();
        output.destroy();
        await fs.unlink(job.filePath).catch(() => {});
        return;
      }

      const batch = episodes.slice(i, i + CONCURRENCY);
      const results = await Promise.allSettled(
        batch.map(async (ep) => {
          const prepared = await prepareEpisodeWithRetry(ep.id);
          return { ep, prepared };
        })
      );

      // Sort batch results strictly by episode number before appending into archive
      const fulfilled = results
        .filter(
          (
            r
          ): r is PromiseFulfilledResult<{
            ep: { id: string; number: number };
            prepared: Awaited<ReturnType<typeof prepareEpisodeMp4ToFile>>;
          }> => r.status === 'fulfilled'
        )
        .sort((a, b) => a.value.ep.number - b.value.ep.number);

      for (const r of results) {
        if (r.status === 'rejected') {
          job.failedCount += 1;
        }
      }

      let detectedDef = '';
      for (const item of fulfilled) {
        if (job.cancelled) break;
        const { ep, prepared } = item.value;
        if (!detectedDef && prepared.definition) {
          detectedDef = prepared.definition;
          if (job.quality === 'max') {
            job.quality = detectedDef;
          }
        }
        const epPad = String(ep.number).padStart(padWidth, '0');
        const entryName = `${folderName}/${epPad}.mp4`;

        // Wait for each entry stream to finish reading before unlinking the temp episode file
        await new Promise<void>((resolve, reject) => {
          const readStream = fsSync.createReadStream(prepared.filePath);
          readStream.once('error', reject);
          readStream.once('close', resolve);
          archive.append(readStream, {
            name: entryName,
            date: new Date(baseTimestamp + ep.number * 2000),
          });
        });
        await fs.unlink(prepared.filePath).catch(() => {});

        job.completedCount += 1;
        job.currentEpisode = ep.number;
        job.totalBytes += prepared.fileSize;
        job.speedMbps = prepared.speedMbps;
      }
    }

    if (job.cancelled) {
      archive.abort();
      output.destroy();
      await fs.unlink(job.filePath).catch(() => {});
      return;
    }

    if (job.completedCount === 0) {
      throw new Error('មិនអាចទាញយកភាគណាមួយចូល ZIP បានទេ។ សូមសាកល្បងម្ដងទៀត។');
    }

    if (job.coverUrl && !job.cancelled) {
      const poster = await fetchPosterBuffer(job.coverUrl, true).catch(() => null);
      if (poster) {
        archive.append(poster.buffer, {
          name: `${folderName}/poster.${poster.ext}`,
          date: new Date(baseTimestamp),
        });
        job.totalBytes += poster.buffer.length;
      }
    }

    await archive.finalize();
    await archiveDone;

    const stat = await fs.stat(job.filePath);
    job.totalBytes = stat.size;
    job.status = 'ready';
    job.downloadUrl = `/api/hongguo/zip-jobs/${job.jobId}/download`;
    job.expiresAt = Date.now() + 10 * 60 * 1000;
  } catch (err) {
    if (!job.cancelled) {
      job.status = 'error';
      job.error = err instanceof Error ? err.message : 'មិនអាចខ្ចប់ឯកសារ ZIP បានទេ។';
    }
    await fs.unlink(job.filePath).catch(() => {});
  } finally {
    await Promise.all(tempEpFiles.map((f) => fs.unlink(f).catch(() => {})));
  }
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '1mb' }));

  // 1. Live Hongguo Recommendations
  app.get('/api/hongguo/recommendations', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const sections = await getRecommendations(refresh);
      res.json({ sections });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'មិនអាចទាញយករឿងណែនាំពី Hongguo បានទេ។',
      });
    }
  });

  // 2. Live Search on Hongguo
  app.get('/api/hongguo/search', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      if (!q) {
        return res.json({ items: [] });
      }
      const items = await searchDramas(q);
      res.json({ items });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'ការស្វែងរកមានបញ្ហា។',
      });
    }
  });

  // 3. Resolve Hongguo Link or Series ID -> Full Drama + All Episodes
  app.post('/api/hongguo/resolve', async (req, res) => {
    try {
      const input = String(req.body?.input || '').trim();
      const seriesId = await resolveSeriesIdFromInput(input);
      const detail = await getDramaDetail(seriesId);
      res.json({ drama: detail });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'មិនអាចឆែក Link នេះបានទេ។',
      });
    }
  });

  // 4. Inspect Episode Stream Qualities & Bitrates
  app.get('/api/hongguo/episode-info', async (req, res) => {
    try {
      const episodeId = String(req.query.episodeId || '').trim();
      const meta = await getEpisodePlaybackMeta(episodeId);
      res.json(meta);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'មិនអាចពិនិត្យកម្រិតវីដេអូបានទេ។',
      });
    }
  });

  // 5. Speed Probe (measures real server->CDN throughput for adaptive acceleration)
  app.get('/api/hongguo/speed-probe', async (_req, res) => {
    try {
      const started = Date.now();
      const probeRes = await fetch('https://hongguoduanju.com/', {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      });
      const buf = Buffer.from(await probeRes.arrayBuffer());
      const elapsedSec = Math.max(0.03, (Date.now() - started) / 1000);
      const mbps = Number((((buf.length * 8) / 1_000_000) / elapsedSec).toFixed(2));
      const recommendedThreads: ThreadMode = mbps >= 30 ? 12 : mbps >= 12 ? 8 : 4;
      res.json({
        latencyMs: Date.now() - started,
        mbps,
        recommendedThreads,
      });
    } catch {
      res.json({ latencyMs: 120, mbps: 25, recommendedThreads: 8 });
    }
  });

  // 6. Direct Episode Download & Preview Streaming (Disk-backed H.264 Full HD + Range)
  app.get('/api/hongguo/download', async (req, res) => {
    const tmpFile = path.resolve(os.tmpdir(), `hg_dl_${crypto.randomUUID()}.mp4`);
    const cleanupTmp = () => {
      fs.unlink(tmpFile).catch(() => {});
    };

    try {
      const episodeId = String(req.query.episodeId || '').trim();
      const quality = parseQuality(req.query.quality);
      const threads = parseThreads(req.query.threads);
      const codec = parseCodec(req.query.codec);
      const mode = req.query.mode === 'preview' ? 'preview' : 'download';
      const filename = sanitizeFilename(String(req.query.filename || episodeId));

      const ac = new AbortController();
      req.on('close', () => {
        if (!res.writableEnded) ac.abort();
      });

      const prepared = await prepareEpisodeMp4ToFile(
        episodeId,
        tmpFile,
        quality,
        threads,
        undefined,
        ac.signal,
        { targetCodec: codec }
      );
      const total = prepared.fileSize;

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Original-Definition', prepared.definition);
      res.setHeader('X-Download-Speed-Mbps', String(prepared.speedMbps));
      res.setHeader('X-Threads-Used', String(prepared.threadsUsed));
      res.setHeader('X-Video-Resolution', `${prepared.width}x${prepared.height}`);
      res.setHeader('X-Video-Codec', prepared.codec);
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-Original-Definition, X-Download-Speed-Mbps, X-Threads-Used, X-Video-Resolution, X-Video-Codec, Content-Length'
      );

      if (mode === 'download') {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(`${filename}.mp4`)}`
        );
      } else {
        res.setHeader('Content-Disposition', 'inline');
      }

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = Number(match[1]);
          const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
          if (start >= total || start > end) {
            cleanupTmp();
            return res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          }
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
          res.setHeader('Content-Length', String(end - start + 1));
          const stream = fsSync.createReadStream(prepared.filePath, { start, end });
          stream.pipe(res);
          stream.on('close', cleanupTmp);
          stream.on('error', () => {
            cleanupTmp();
            if (!res.headersSent) res.status(500).end();
            else res.end();
          });
          return;
        }
      }

      res.setHeader('Content-Length', String(total));
      const stream = fsSync.createReadStream(prepared.filePath);
      stream.pipe(res);
      stream.on('close', cleanupTmp);
      stream.on('error', () => {
        cleanupTmp();
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
    } catch (err) {
      cleanupTmp();
      if (!res.headersSent) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'ការទាញយកវីដេអូបរាជ័យ។',
        });
      }
    }
  });

  // 6A-Turbo. Single-shot fast-decrypt stream for GPU WebCodecs (eliminates prepare/poll/delete round-trips)
  app.get('/api/hongguo/episodes/fast-original', async (req, res) => {
    const episodeId = String(req.query.episodeId || '').trim();
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(episodeId)) {
      return res.status(400).json({ error: 'Episode ID មិនត្រឹមត្រូវ។' });
    }
    const quality = parseQuality(req.query.quality);
    const threads = parseThreads(req.query.threads);

    const tmpPath = path.resolve(os.tmpdir(), `hg_fast_${crypto.randomUUID()}.mp4`);
    const abortController = new AbortController();
    let cleaned = false;
    const cleanupTmp = () => {
      if (cleaned) return;
      cleaned = true;
      fs.unlink(tmpPath).catch(() => {});
    };

    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
        cleanupTmp();
      }
    });

    try {
      const prepared = await prepareEpisodeMp4ToFile(
        episodeId,
        tmpPath,
        quality,
        threads,
        undefined,
        abortController.signal,
        { targetCodec: 'original' }
      );

      if (abortController.signal.aborted || res.destroyed) {
        cleanupTmp();
        return;
      }

      // Stay safely under Cloud Run's 32 MiB HTTP/1.1 response cap; cached file lets chunked prepare hit instantly
      if (prepared.fileSize > 26 * 1024 * 1024) {
        cleanupTmp();
        return res.status(202).json({
          fallbackToPrepare: true,
          fileSize: prepared.fileSize,
          definition: prepared.definition,
          resolution: `${prepared.width}x${prepared.height}`,
        });
      }

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(prepared.fileSize));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Video-Definition', prepared.definition);
      res.setHeader('X-Video-Resolution', `${prepared.width}x${prepared.height}`);
      res.setHeader('X-Video-Codec', prepared.codec);
      res.setHeader('X-Speed-Mbps', String(prepared.speedMbps || 0));

      const stream = fsSync.createReadStream(prepared.filePath);
      stream.pipe(res);
      stream.on('close', cleanupTmp);
      stream.on('error', () => {
        cleanupTmp();
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
    } catch (err) {
      cleanupTmp();
      if (!res.headersSent) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'ការទាញយកវីដេអូបរាជ័យ។',
        });
      }
    }
  });

  // 6B. Async Episode Prepare Jobs (immune to proxy timeouts & 32MB response limits during H.264 Full HD encoding)
  app.post('/api/hongguo/episodes/prepare', (req, res) => {
    try {
      const episodeId = String(req.body?.episodeId || '').trim();
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(episodeId)) {
        return res.status(400).json({ error: 'Episode ID មិនត្រឹមត្រូវ។' });
      }
      const quality = parseQuality(req.body?.quality);
      const threads = parseThreads(req.body?.threads);
      const codec = parseCodec(req.body?.codec);
      const baseName = sanitizeFilename(String(req.body?.filename || episodeId));

      const jobId = crypto.randomUUID();
      const filePath = path.resolve(os.tmpdir(), `hg_ep_${jobId}.mp4`);
      const abortController = new AbortController();

      const job: InternalEpisodePrepJob = {
        jobId,
        episodeId,
        filename: `${baseName}.mp4`,
        quality,
        codec,
        resolvedCodec: codec === 'original' ? 'hevc' : 'h264',
        definition: quality === 'max' ? '1080p' : quality,
        resolution: '',
        status: 'downloading',
        progress: 5,
        totalBytes: 0,
        speedMbps: 0,
        filePath,
        abortController,
        expiresAt: Date.now() + 15 * 60 * 1000,
      };
      epPrepJobs.set(jobId, job);

      void (async () => {
        try {
          const prepared = await prepareEpisodeMp4ToFile(
            episodeId,
            job.filePath,
            quality,
            threads,
            (stage, pct, meta) => {
              if (job.status === 'cancelled') return;
              if (meta?.definition) job.definition = meta.definition;
              if (meta?.width && meta?.height) {
                job.resolution = `${meta.width}x${meta.height}`;
              }
              if (meta?.estimatedTotalBytes && meta.estimatedTotalBytes > 0) {
                job.totalBytes = meta.estimatedTotalBytes;
              }
              if (stage === 'downloading') {
                job.status = 'downloading';
                job.progress = Math.max(5, Math.min(20, pct || 10));
              } else {
                job.status = 'enhancing';
                job.progress = Math.max(20, Math.min(98, 20 + Math.round(((pct || 0) / 100) * 78)));
              }
            },
            abortController.signal,
            { targetCodec: codec }
          );

          if (job.status === 'cancelled' || abortController.signal.aborted) {
            await fs.unlink(job.filePath).catch(() => {});
            return;
          }

          job.definition = prepared.definition;
          job.resolvedCodec = prepared.codec;
          job.resolution = `${prepared.width}x${prepared.height}`;
          job.filename = `${baseName}.mp4`;
          job.totalBytes = prepared.fileSize;
          job.speedMbps = prepared.speedMbps;
          job.progress = 100;
          job.status = 'ready';
          job.expiresAt = Date.now() + 8 * 60 * 1000;
        } catch (err) {
          if (!abortController.signal.aborted && job.status !== 'cancelled') {
            job.status = 'error';
            job.error = err instanceof Error ? err.message : 'ការរៀបចំវីដេអូបរាជ័យ។';
          }
          await fs.unlink(job.filePath).catch(() => {});
        }
      })();

      const { filePath: _fp, abortController: _ac, expiresAt: _ex, ...publicJob } = job;
      res.json({ job: publicJob });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'មិនអាចចាប់ផ្ដើមរៀបចំវីដេអូបានទេ។',
      });
    }
  });

  app.get('/api/hongguo/episodes/prepare/:jobId', (req, res) => {
    const jobId = String(req.params.jobId || '');
    if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
      return res.status(400).json({ error: 'Invalid job ID' });
    }
    const job = epPrepJobs.get(jobId);
    if (!job) {
      return res.status(404).json({ error: 'Job expired or not found' });
    }
    const { filePath: _fp, abortController: _ac, expiresAt: _ex, ...publicJob } = job;
    res.json({ job: publicJob });
  });

  app.get('/api/hongguo/episodes/prepare/:jobId/file', async (req, res) => {
    const jobId = String(req.params.jobId || '');
    if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
      return res.status(400).send('Invalid job ID');
    }
    const job = epPrepJobs.get(jobId);
    if (!job || job.status !== 'ready') {
      return res.status(404).send('Video file not ready or expired');
    }
    const tmpBase = path.resolve(os.tmpdir());
    if (!job.filePath.startsWith(tmpBase + path.sep)) {
      return res.status(403).send('Forbidden');
    }

    // Refresh expiry on active chunked transfers or video seeking
    job.expiresAt = Date.now() + 8 * 60 * 1000;

    try {
      const stat = await fs.stat(job.filePath);
      const total = stat.size;
      const isInline = req.query.inline === '1';
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Original-Definition', job.definition);
      res.setHeader('X-Video-Resolution', job.resolution);
      res.setHeader('X-Video-Codec', job.resolvedCodec);
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-Original-Definition, X-Video-Resolution, X-Video-Codec, Content-Length'
      );
      if (isInline) {
        res.setHeader('Content-Disposition', 'inline');
      } else {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(job.filename)}`
        );
      }

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = Number(match[1]);
          const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
          if (start >= total || start > end) {
            return res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          }
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
          res.setHeader('Content-Length', String(end - start + 1));
          const stream = fsSync.createReadStream(job.filePath, { start, end });
          stream.pipe(res);
          stream.on('error', () => {
            if (!res.headersSent) res.status(500).end();
            else res.end();
          });
          return;
        }
      }

      res.setHeader('Content-Length', String(total));
      const stream = fsSync.createReadStream(job.filePath);
      stream.pipe(res);
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
    } catch {
      res.status(404).send('Video file unavailable');
    }
  });

  app.delete('/api/hongguo/episodes/prepare/:jobId', (req, res) => {
    const jobId = String(req.params.jobId || '');
    if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
      return res.status(400).json({ error: 'Invalid job ID' });
    }
    const job = epPrepJobs.get(jobId);
    if (job) {
      job.status = 'cancelled';
      job.abortController.abort();
      setTimeout(() => cleanupEpPrepJob(jobId), 800);
    }
    res.json({ ok: true });
  });

  // 7A. Start Sequential ZIP Build Job (ordered 1..N with live progress & disk-backed streaming)
  app.post('/api/hongguo/zip-jobs', (req, res) => {
    try {
      const seriesTitle = sanitizeFilename(String(req.body?.seriesTitle || 'Hongguo_Drama'));
      const quality = parseQuality(req.body?.quality);
      const threads = parseThreads(req.body?.threads);
      const codec = parseCodec(req.body?.codec);
      const rawEpisodes = Array.isArray(req.body?.episodes) ? req.body.episodes : [];

      if (rawEpisodes.length === 0) {
        return res.status(400).json({ error: 'សូមជ្រើសរើសយ៉ាងតិច ១ ភាគដើម្បីខ្ចប់ ZIP។' });
      }
      if (rawEpisodes.length > 200) {
        return res.status(400).json({ error: 'សូមជ្រើសរើសអតិបរមា ២០០ ភាគក្នុង ១ ឯកសារ ZIP (អាចប្រើ Range ភាគ 1-200)។' });
      }

      const episodes: Array<{ id: string; number: number }> = rawEpisodes
        .filter((e: any) => typeof e?.id === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(e.id))
        .map((e: any, i: number) => ({
          id: String(e.id),
          number: Number(e.number) || i + 1,
        }))
        .sort((a: { number: number }, b: { number: number }) => a.number - b.number);

      if (episodes.length === 0) {
        return res.status(400).json({ error: 'មិនមាន ID ភាគត្រឹមត្រូវទេ។' });
      }

      const jobId = crypto.randomUUID();
      const firstEp = episodes[0].number;
      const lastEp = episodes[episodes.length - 1].number;
      const maxDefHint = sanitizeFilename(String(req.body?.maxDefinition || '')).replace(/[^a-zA-Z0-9+_-]/g, '');
      const filename = `${seriesTitle}_Ep${firstEp}-${lastEp}.zip`;
      const filePath = path.resolve(os.tmpdir(), `hg_zip_${jobId}.zip`);
      const rawCoverUrl = typeof req.body?.coverUrl === 'string' ? req.body.coverUrl.trim() : '';

      const job: InternalZipJob = {
        jobId,
        seriesTitle,
        quality: quality === 'max' && maxDefHint ? maxDefHint : quality,
        codec,
        targetCodec: codec,
        status: 'building',
        completedCount: 0,
        totalCount: episodes.length,
        failedCount: 0,
        currentEpisode: firstEp,
        totalBytes: 0,
        speedMbps: 0,
        filename,
        filePath,
        cancelled: false,
        expiresAt: Date.now() + 20 * 60 * 1000,
        coverUrl: rawCoverUrl || undefined,
      };

      zipJobs.set(jobId, job);

      // Start building asynchronously
      void buildSequentialZipJob(job, episodes, threads);

      const { filePath: _fp, cancelled: _c, expiresAt: _ex, targetCodec: _tc, ...publicJob } = job;
      res.json({ job: publicJob });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'មិនអាចចាប់ផ្ដើមខ្ចប់ ZIP បានទេ។',
      });
    }
  });

  // 7B. Poll Sequential ZIP Job Progress
  app.get('/api/hongguo/zip-jobs/:jobId', (req, res) => {
    const jobId = String(req.params.jobId || '');
    if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
      return res.status(400).json({ error: 'Invalid job ID' });
    }
    const job = zipJobs.get(jobId);
    if (!job) {
      return res.status(404).json({ error: 'រកមិនឃើញកិច្ចការ ZIP នេះទេ ឬវាផុតកំណត់ហើយ។' });
    }
    const { filePath: _fp, cancelled: _c, expiresAt: _ex, targetCodec: _tc, ...publicJob } = job;
    res.json({ job: publicJob });
  });

  // 7C. Download Completed Sequential ZIP Archive via Native Browser Stream
  app.get('/api/hongguo/zip-jobs/:jobId/download', async (req, res) => {
    const jobId = String(req.params.jobId || '');
    if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
      return res.status(400).send('Invalid job ID');
    }
    const job = zipJobs.get(jobId);
    if (!job || job.status !== 'ready') {
      return res.status(404).send('ZIP archive is not ready or expired');
    }

    const tmpBase = path.resolve(os.tmpdir());
    if (!job.filePath.startsWith(tmpBase + path.sep)) {
      return res.status(403).send('Forbidden');
    }

    try {
      const stat = await fs.stat(job.filePath);
      const total = stat.size;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(job.filename)}`
      );

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = Number(match[1]);
          const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
          if (start >= total || start > end) {
            return res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          }
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
          res.setHeader('Content-Length', String(end - start + 1));
          const stream = fsSync.createReadStream(job.filePath, { start, end });
          stream.pipe(res);
          stream.on('error', () => {
            if (!res.headersSent) res.status(500).end();
            else res.end();
          });
          return;
        }
      }

      res.setHeader('Content-Length', String(total));
      const stream = fsSync.createReadStream(job.filePath);
      stream.pipe(res);
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
    } catch {
      res.status(404).send('ZIP file unavailable');
    }
  });

  // 7D. Cancel ZIP Job
  app.delete('/api/hongguo/zip-jobs/:jobId', (req, res) => {
    const jobId = String(req.params.jobId || '');
    if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
      return res.status(400).json({ error: 'Invalid job ID' });
    }
    const job = zipJobs.get(jobId);
    if (job) {
      job.cancelled = true;
      job.status = 'cancelled';
      setTimeout(() => cleanupZipJob(jobId), 1500);
    }
    res.json({ ok: true });
  });

  // 7E. Export Native Android Studio Kotlin Project (.ZIP with Media3 GPU H.264 + GitHub Actions APK builder)
  app.get('/api/android-project/download', async (_req, res) => {
    try {
      const androidDir = path.resolve(process.cwd(), 'android-app');
      await fs.access(androidDir);

      const files: Array<{ absPath: string; relPath: string }> = [];
      const walk = async (dir: string, relPrefix: string) => {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          const abs = path.join(dir, entry.name);
          const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            await walk(abs, rel);
          } else if (entry.isFile()) {
            files.push({ absPath: abs, relPath: rel });
          }
        }
      };
      await walk(androidDir, 'HongguoDownloaderPro');

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="HongguoDownloaderPro-AndroidStudio.zip"'
      );
      res.setHeader('Cache-Control', 'no-store');

      const ZipArchiveCtor = (
        archiverNamespace as unknown as {
          ZipArchive: new (opts: { zlib?: { level: number } }) => archiverNamespace.Archiver;
        }
      ).ZipArchive;
      const archive = new ZipArchiveCtor({ zlib: { level: 6 } });
      archive.on('error', () => {
        if (!res.headersSent) res.status(500).json({ error: 'មិនអាចខ្ចប់គម្រោង Android បានទេ។' });
        else res.end();
      });
      archive.pipe(res);
      for (const f of files) {
        archive.file(f.absPath, { name: f.relPath });
      }
      await archive.finalize();
    } catch {
      if (!res.headersSent) {
        res.status(404).json({ error: 'រកមិនឃើញគម្រោង Android Studio ទេ។' });
      }
    }
  });

  // 8. SSRF-Allowlisted Image Proxy (ensures posters never break & supports HQ poster download)
  app.get('/api/proxy/image', async (req, res) => {
    try {
      const targetUrl = String(req.query.url || '');
      const fallbackUrl = String(req.query.fallback || '');
      const highQuality = req.query.hq === '1' || req.query.download === '1';
      const asDownload = req.query.download === '1';
      const reqFilename = sanitizeFilename(String(req.query.filename || 'poster'));

      if (!isAllowedImageUrl(targetUrl)) {
        return res.status(403).send('Forbidden image host');
      }

      if (highQuality) {
        const poster = await fetchPosterBuffer(
          fallbackUrl
            ? `/api/proxy/image?url=${encodeURIComponent(targetUrl)}&fallback=${encodeURIComponent(fallbackUrl)}`
            : targetUrl,
          true
        );
        if (!poster) {
          return res.status(404).send('Image not found');
        }
        res.setHeader('Content-Type', poster.contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        if (asDownload) {
          res.setHeader(
            'Content-Disposition',
            `attachment; filename*=UTF-8''${encodeURIComponent(`${reqFilename}.${poster.ext}`)}`
          );
        }
        return res.send(poster.buffer);
      }

      let upstream = await fetch(targetUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/webp,image/png,image/jpeg,*/*' },
        signal: AbortSignal.timeout(8000),
      });

      if (!upstream.ok && fallbackUrl && isAllowedImageUrl(fallbackUrl)) {
        upstream = await fetch(fallbackUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/webp,image/png,image/jpeg,*/*' },
          signal: AbortSignal.timeout(8000),
        });
      }

      if (!upstream.ok) {
        return res.status(404).send('Image not found');
      }

      const contentType = upstream.headers.get('content-type') || 'image/webp';
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch {
      res.status(502).send('Image proxy failed');
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        return next(err);
      }
      const message =
        err instanceof Error ? err.message : 'មានបញ្ហាមិនរំពឹងទុកលើម៉ាស៊ីនមេ។';
      if (req.path.startsWith('/api')) {
        return res.status(500).json({ error: message });
      }
      return res.status(500).send(message);
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hongguo Downloader Pro running on http://0.0.0.0:${PORT}`);
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
