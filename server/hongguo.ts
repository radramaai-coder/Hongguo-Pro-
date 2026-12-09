import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { createClient, memoryProfileStore } from 'openhongguo';
import type { Client, Episode, PlaybackResult, Series, Stream } from 'openhongguo';
import type {
  DramaDetail,
  DramaEpisode,
  DramaSummary,
  EpisodePlaybackMeta,
  RecommendationSection,
  ThreadMode,
  VideoCodec,
  VideoQuality,
} from '../src/types/hongguo.ts';

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; 23116PN5BC) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

const ALLOWED_HONGGUO_SUFFIXES = [
  'hongguoduanju.com',
  'novelquickapp.com',
  'changdunovel.com',
  'fanqienovel.com',
  'fqnovel.com',
  'snssdk.com',
  'douyin.com',
  'iesdouyin.com',
  'kylin.hainanyuyue.com',
  'zijieapi.com',
  'bytedance.com',
];

function isAllowedHongguoHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  if (isPrivateOrLoopbackHost(host)) return false;
  return ALLOWED_HONGGUO_SUFFIXES.some(
    (domain) => host === domain || host.endsWith(`.${domain}`)
  );
}

const ALLOWED_IMAGE_SUFFIXES = [
  '.byteimg.com',
  '.fqnovelpic.com',
  '.douyinpic.com',
  '.fqnovelstatic.com',
  '.pstatp.com',
];

function getStreamRank(stream: {
  definition?: string;
  quality?: string;
  width?: number;
  height?: number;
}): number {
  const def = (stream.definition || '').trim().toLowerCase();
  const q = (stream.quality || '').trim().toLowerCase();
  let defScore = 0;

  if (def.includes('4k') || def.includes('2160')) defScore = 2160;
  else if (def.includes('2k') || def.includes('1440') || def.includes('qhd')) defScore = 1440;
  else if (def.includes('1080p+') || def.includes('1080p60') || def.includes('1080_hdr')) defScore = 1090;
  else if (def.includes('1080')) defScore = 1080;
  else if (def.includes('720')) defScore = 720;
  else if (def.includes('540')) defScore = 540;
  else if (def.includes('480')) defScore = 480;
  else if (def.includes('360')) defScore = 360;
  else if (def.includes('original') || q.includes('original')) defScore = 2000;
  else {
    const numMatch = def.match(/(\d{3,4})p?/);
    if (numMatch) defScore = Number(numMatch[1]);
  }

  const w = stream.width || 0;
  const h = stream.height || 0;
  const shortSide = w > 0 && h > 0 ? Math.min(w, h) : Math.max(w, h);
  return Math.max(defScore, shortSide);
}

function sortStreamsByQuality(streams: Stream[]): Stream[] {
  return [...streams].sort((a, b) => {
    const rankDiff = getStreamRank(b) - getStreamRank(a);
    if (rankDiff !== 0) return rankDiff;
    const singleFileA = a.hls || a.dash ? 0 : 1;
    const singleFileB = b.hls || b.dash ? 0 : 1;
    if (singleFileB !== singleFileA) return singleFileB - singleFileA;
    const bitDiff = (b.bitrate || 0) - (a.bitrate || 0);
    if (bitDiff !== 0) return bitDiff;
    return (b.size || 0) - (a.size || 0);
  });
}

let clientPromise: Promise<Client> | null = null;

async function getClient(): Promise<Client> {
  if (!clientPromise) {
    clientPromise = createClient({
      profile: memoryProfileStore(),
      timeoutMs: 20000,
      retryAttempts: 3,
      deviceResets: 2,
      device: {
        brand: 'Xiaomi',
        model: '23116PN5BC',
        os_version: '14',
        os_api: 34,
        build: 'UKQ1.230804.001',
        resolution: '3200*1440',
        dpi: 522,
        channel: 'xiaomi_8662_64',
      },
    }).catch((err) => {
      clientPromise = null;
      throw err;
    });
  }
  return clientPromise;
}

function shouldResetClientSession(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /DEVICE_REJECTED|ANONYMOUS_LIMITED|ECONNRESET|ETIMEDOUT|fetch failed|session/i.test(msg);
}

async function withClientRetry<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  try {
    const client = await getClient();
    return await fn(client);
  } catch (err) {
    if (shouldResetClientSession(err)) {
      clientPromise = null;
      const freshClient = await getClient();
      return await fn(freshClient);
    }
    throw err;
  }
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }

  const ipType = net.isIP(lower);
  if (ipType === 4) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  } else if (ipType === 6) {
    if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

export function isAllowedImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (isPrivateOrLoopbackHost(host)) return false;
    return ALLOWED_IMAGE_SUFFIXES.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix));
  } catch {
    return false;
  }
}

export function normalizeCoverUrl(rawUrl?: string): string {
  if (!rawUrl) return '';
  // Convert ByteDance .heic cover links to web-compatible byteimg .webp using the shared novel-pic hash
  const novelPicMatch = rawUrl.match(/\/novel-pic\/([a-f0-9]{20,64})/i);
  if (novelPicMatch && (rawUrl.includes('.heic') || rawUrl.includes('fqnovelpic.com'))) {
    const hash = novelPicMatch[1];
    return `/api/proxy/image?url=${encodeURIComponent(
      `https://p3-novel.byteimg.com/novel-pic/${hash}~tplv-shrink:640:0.webp`
    )}&fallback=${encodeURIComponent(rawUrl)}`;
  }
  if (isAllowedImageUrl(rawUrl)) {
    return `/api/proxy/image?url=${encodeURIComponent(rawUrl)}`;
  }
  return '';
}

function extFromContentType(contentType: string): string {
  const ct = contentType.toLowerCase();
  if (ct.includes('png')) return 'png';
  if (ct.includes('webp')) return 'webp';
  return 'jpg';
}

export function extractPosterCandidates(coverInput: string, highQuality = true): string[] {
  const candidates: string[] = [];
  const pushUnique = (u: string) => {
    if (u && isAllowedImageUrl(u) && !candidates.includes(u)) {
      candidates.push(u);
    }
  };

  let primary = coverInput.trim();
  let fallback = '';

  if (primary.startsWith('/api/proxy/image')) {
    try {
      const parsed = new URL(primary, 'http://localhost');
      primary = parsed.searchParams.get('url') || '';
      fallback = parsed.searchParams.get('fallback') || '';
    } catch {
      return [];
    }
  }

  if (highQuality) {
    const hashMatch = (primary || fallback).match(/\/novel-pic\/([a-f0-9]{20,64})/i);
    if (hashMatch) {
      pushUnique(`https://p3-novel.byteimg.com/novel-pic/${hashMatch[1]}~tplv-noop.jpeg`);
    }
  }

  if (primary) pushUnique(primary);
  if (fallback) pushUnique(fallback);
  return candidates;
}

export async function fetchPosterBuffer(
  coverInput: string,
  highQuality = true
): Promise<{ buffer: Buffer; contentType: string; ext: string } | null> {
  const urls = extractPosterCandidates(coverInput, highQuality);
  for (const url of urls) {
    try {
      const upstream = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/jpeg,image/png,image/webp,*/*' },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok) continue;
      const contentType = upstream.headers.get('content-type') || 'image/jpeg';
      if (!contentType.toLowerCase().startsWith('image/')) continue;
      const buffer = Buffer.from(await upstream.arrayBuffer());
      if (buffer.length === 0) continue;
      return { buffer, contentType, ext: extFromContentType(contentType) };
    } catch {
      // try next candidate
    }
  }
  return null;
}

function extractRouterData(html: string): Record<string, any> | null {
  const marker = '_ROUTER_DATA = ';
  const start = html.indexOf(marker);
  if (start === -1) return null;
  const jsonStart = start + marker.length;
  let depth = 0;
  let inStr = false;
  let esc = false;
  let endIdx = -1;

  for (let i = jsonStart; i < html.length; i++) {
    const ch = html[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === '\\') {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (!inStr) {
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          endIdx = i + 1;
          break;
        }
      }
    }
  }

  if (endIdx === -1) return null;
  try {
    return JSON.parse(html.slice(jsonStart, endIdx));
  } catch {
    return null;
  }
}

function extractUrlsFromInput(input: string): string[] {
  const matches = input.match(/https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gi) || [];
  return matches
    .map((u) => u.replace(/[.,;:!?)'"\]]+$/, ''))
    .filter(Boolean);
}

function extractSeriesIdFromString(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{10,24}$/.test(trimmed)) {
    return trimmed;
  }

  const candidates = [trimmed];
  try {
    const once = decodeURIComponent(trimmed);
    if (once !== trimmed) candidates.push(once);
    try {
      const twice = decodeURIComponent(once);
      if (twice !== once) candidates.push(twice);
    } catch {
      // ignore second decode failure
    }
  } catch {
    // ignore decode failure
  }

  for (const candidate of candidates) {
    // Parse standard URLs & custom app deep links (e.g. dragon1967://, snssdk1967://)
    const schemeUrls = candidate.match(/[a-z][a-z0-9+.-]*:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gi) || [];
    for (const rawUrl of schemeUrls) {
      try {
        const parsed = new URL(rawUrl);
        for (const key of [
          'series_id',
          'video_series_id',
          'book_id',
          'seriesId',
          'bookId',
          'drama_id',
          'album_id',
        ]) {
          const val = parsed.searchParams.get(key);
          if (val && /^\d{10,24}$/.test(val)) return val;
        }

        for (const nestedKey of ['url', 'target', 'redirect', 'jump_url', 'schema', 'scheme']) {
          const nestedVal = parsed.searchParams.get(nestedKey);
          if (nestedVal) {
            const nestedId = extractSeriesIdFromString(nestedVal);
            if (nestedId) return nestedId;
          }
        }

        const pathMatch = parsed.pathname.match(/\/(?:player|detail|series|video|short|drama)\/(\d{10,24})/);
        if (pathMatch) return pathMatch[1];
      } catch {
        // ignore URL parse error
      }
    }

    const paramMatch = candidate.match(
      /(?:series_id|video_series_id|book_id|seriesId|bookId|drama_id)(?:=|:|"|'|\s|%3D)+(\d{10,24})/i
    );
    if (paramMatch) return paramMatch[1];
  }

  return null;
}

function extractSeriesIdFromHtml(html: string, currentUrl: string): { id?: string; nextUrl?: string } {
  const routerData = extractRouterData(html);
  if (routerData) {
    const serialized = JSON.stringify(routerData);
    const idMatch = serialized.match(
      /"(?:series_id|video_series_id|seriesId|book_id|drama_id)"\s*:\s*"?(\d{10,24})"?/
    );
    if (idMatch) return { id: idMatch[1] };
  }

  const metaMatch = html.match(
    /<(?:meta[^>]+(?:property|name)=["'](?:og:url|al:android:url|al:ios:url)["'][^>]+content|link[^>]+rel=["']canonical["'][^>]+href)=["']([^"']+)["']/i
  );
  if (metaMatch?.[1]) {
    const metaId = extractSeriesIdFromString(metaMatch[1]);
    if (metaId) return { id: metaId };
  }

  const jsonMatch = html.match(
    /["']?(?:series_id|video_series_id|seriesId|book_id|drama_id)["']?\s*[:=]\s*["']?(\d{10,24})["']?/
  );
  if (jsonMatch) return { id: jsonMatch[1] };

  const deepLinkMatch = html.match(
    /(?:dragon\d*|snssdk\d*|novelquickapp|hongguo):\/\/[^\s"'<>]+/i
  );
  if (deepLinkMatch) {
    const dlId = extractSeriesIdFromString(deepLinkMatch[0]);
    if (dlId) return { id: dlId };
  }

  const jsRedirectMatch = html.match(
    /(?:window\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']|location\.replace\(\s*["']([^"']+)["']\s*\)/i
  );
  const redirectTarget = jsRedirectMatch?.[1] || jsRedirectMatch?.[2];
  if (redirectTarget) {
    const directId = extractSeriesIdFromString(redirectTarget);
    if (directId) return { id: directId };
    try {
      const resolved = new URL(redirectTarget, currentUrl);
      if ((resolved.protocol === 'https:' || resolved.protocol === 'http:') && !isPrivateOrLoopbackHost(resolved.hostname)) {
        return { nextUrl: resolved.toString() };
      }
    } catch {
      // ignore invalid JS redirect URL
    }
  }

  return {};
}

async function resolveShortUrlWithUa(rawUrl: string, userAgent: string): Promise<string | null> {
  let currentUrl = rawUrl;
  const visited = new Set<string>();

  for (let hop = 0; hop < 8; hop++) {
    const directId = extractSeriesIdFromString(currentUrl);
    if (directId) return directId;

    if (visited.has(currentUrl)) break;
    visited.add(currentUrl);

    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      return null;
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }

    const host = parsed.hostname.toLowerCase();
    if (isPrivateOrLoopbackHost(host)) {
      throw new Error('Blocked private or loopback host.');
    }

    if (hop === 0 && !isAllowedHongguoHost(host)) {
      throw new Error(
        'សូមបញ្ចូល Link ពី App 红果 / hongguoduanju.com / novelquickapp.com ឬ Series ID។'
      );
    }

    const res = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': userAgent,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(10000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) break;
      const locId = extractSeriesIdFromString(location);
      if (locId) return locId;

      try {
        const nextUrl = new URL(location, currentUrl);
        if (isPrivateOrLoopbackHost(nextUrl.hostname)) {
          throw new Error('Redirect blocked for security.');
        }
        currentUrl = nextUrl.toString();
        continue;
      } catch (err) {
        if (err instanceof Error && err.message.includes('Redirect blocked')) throw err;
        break;
      }
    }

    const html = await res.text();
    const extracted = extractSeriesIdFromHtml(html, currentUrl);
    if (extracted.id) return extracted.id;
    if (extracted.nextUrl) {
      currentUrl = extracted.nextUrl;
      continue;
    }
    break;
  }

  return null;
}

async function resolveShortHongguoUrl(rawUrl: string): Promise<string | null> {
  // Try Mobile UA first (Hongguo app short links expose H5 detail/redirect on mobile), then Desktop UA
  const mobileResolved = await resolveShortUrlWithUa(rawUrl, MOBILE_UA);
  if (mobileResolved) return mobileResolved;
  return await resolveShortUrlWithUa(rawUrl, DESKTOP_UA);
}

function extractShareTitleFromText(input: string): string | null {
  const bookTitleMatch = input.match(/《([^》]{2,80})》/);
  if (bookTitleMatch?.[1]) {
    return bookTitleMatch[1].trim();
  }
  return null;
}

export async function resolveSeriesIdFromInput(rawInput: string): Promise<string> {
  const cleaned = rawInput.trim();
  if (!cleaned) {
    throw new Error('សូមបញ្ចូល Link ឬ Series ID ពី Hongguo ជាមុនសិន។');
  }

  const direct = extractSeriesIdFromString(cleaned);
  if (direct) return direct;

  const urls = extractUrlsFromInput(cleaned);
  let lastUrlError: Error | null = null;

  for (const url of urls) {
    try {
      const resolved = await resolveShortHongguoUrl(url);
      if (resolved) return resolved;
    } catch (err) {
      lastUrlError = err instanceof Error ? err : new Error(String(err));
    }
  }

  // Fallback: extract drama title from Hongguo App share text (e.g. 《剧名》) or direct title input
  const shareTitle = extractShareTitleFromText(cleaned);
  const titleQuery =
    shareTitle ||
    (urls.length === 0 && cleaned.length >= 2 && cleaned.length <= 80 ? cleaned : null);

  if (titleQuery) {
    try {
      const matches = await searchDramas(titleQuery);
      if (matches.length > 0) {
        const normalizedQuery = titleQuery.toLowerCase();
        const exact = matches.find((m) => m.title.trim().toLowerCase() === normalizedQuery);
        return (exact || matches[0]).id;
      }
    } catch {
      // fall through to descriptive error below
    }
  }

  if (lastUrlError) {
    throw lastUrlError;
  }

  if (urls.length === 0) {
    throw new Error(
      'រកមិនឃើញរឿង ឬ Link ត្រឹមត្រូវទេ។ សូមបិទភ្ជាប់ Link Share ពី App 红果, Series ID ឬឈ្មោះរឿងពេញ។'
    );
  }

  throw new Error(
    'មិនអាចទាញយក Series ID ពី Link នេះបានទេ។ សូមសាកល្បង Copy ទាំងអត្ថបទ Share (មាន《ឈ្មោះរឿង》) ពី App 红果 ឬបញ្ចូលឈ្មោះរឿងផ្ទាល់។'
  );
}

// Cache recommendations briefly (3 minutes) for crisp navigation
let recsCache: { expiresAt: number; sections: RecommendationSection[] } | null = null;

export async function getRecommendations(forceRefresh = false): Promise<RecommendationSection[]> {
  if (!forceRefresh && recsCache && Date.now() < recsCache.expiresAt) {
    return recsCache.sections;
  }

  const sections: RecommendationSection[] = [];

  // 1. Live scrape from hongguoduanju.com homepage (real-time official website recommendations!)
  try {
    const res = await fetch('https://hongguoduanju.com/', {
      headers: {
        'User-Agent': DESKTOP_UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(10000),
    });

    if (res.ok) {
      const html = await res.text();
      const routerData = extractRouterData(html);
      const homeSections = routerData?.loaderData?.page?.homeSections;
      if (Array.isArray(homeSections)) {
        for (const sec of homeSections) {
          if (!Array.isArray(sec.video_list) || sec.video_list.length === 0) continue;
          const items: DramaSummary[] = sec.video_list
            .filter((item: any) => item?.series_id && item?.series_title)
            .map((item: any) => ({
              id: String(item.series_id),
              title: String(item.series_title),
              description: String(item.series_intro || ''),
              coverUrl: normalizeCoverUrl(item.series_cover),
              episodeCount: Number(item.episode_cnt || 0),
              rightText: String(item.episode_right_text || (item.episode_cnt ? `全${item.episode_cnt}集` : '')),
              tags: Array.isArray(item.category_list)
                ? item.category_list.map((c: any) => String(c.name || '')).filter(Boolean).slice(0, 4)
                : [],
              section: String(sec.tab_name || ''),
              rank: typeof item.rank === 'number' ? item.rank : undefined,
              heatText: item.hot_score_data?.text ? String(item.hot_score_data.text) : undefined,
            }));

          if (items.length > 0) {
            sections.push({
              id: String(sec.tab_type || sec.tab_name || sections.length),
              title: String(sec.tab_name || 'Recommended'),
              items,
            });
          }
        }
      }
    }
  } catch (err) {
    console.warn('hongguoduanju.com homepage fetch fallback:', err instanceof Error ? err.message : err);
  }

  // 2. Also pull live Hongguo App Discover feed via openhongguo SDK
  try {
    const client = await getClient();
    const disc = await client.discover();
    if (disc.items.length > 0) {
      const appItems: DramaSummary[] = disc.items.map((item) => ({
        id: item.id,
        title: item.title,
        description: item.description || '',
        coverUrl: normalizeCoverUrl(item.cover_url),
        episodeCount: item.episode_count || 0,
        rightText: item.episode_count ? `全${item.episode_count}集` : '',
        tags: item.category ? [item.category] : ['Hongguo Feed'],
        section: '精选推荐',
      }));
      sections.unshift({
        id: 'app-discover',
        title: 'រឿងល្បីណែនាំផ្ទាល់ (精选推荐)',
        items: appItems,
      });
    }
  } catch (err) {
    console.warn('openhongguo discover warning:', err instanceof Error ? err.message : err);
  }

  if (sections.length > 0) {
    recsCache = {
      expiresAt: Date.now() + 3 * 60 * 1000,
      sections,
    };
  }

  return sections;
}

export async function searchDramas(query: string): Promise<DramaSummary[]> {
  const q = query.trim();
  if (!q) return [];

  const client = await getClient();
  const page = await client.search(q, { pageSize: 24 });
  return page.items.map((item) => ({
    id: item.id,
    title: item.title,
    description: item.description || '',
    coverUrl: normalizeCoverUrl(item.cover_url),
    episodeCount: item.episode_count || 0,
    rightText: item.episode_count ? `全${item.episode_count}集` : '',
    tags: item.category ? [item.category] : [],
  }));
}

async function fetchWebDetailFallback(seriesId: string): Promise<{
  coverUrl?: string;
  description?: string;
  tags?: string[];
  rightText?: string;
  title?: string;
  episodeCount?: number;
} | null> {
  try {
    const res = await fetch(`https://hongguoduanju.com/detail?series_id=${encodeURIComponent(seriesId)}`, {
      headers: {
        'User-Agent': DESKTOP_UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const routerData = extractRouterData(html);
    const detail = routerData?.loaderData?.detail_page?.seriesDetail;
    if (!detail) return null;
    return {
      title: detail.series_name,
      coverUrl: normalizeCoverUrl(detail.series_cover),
      description: detail.series_intro,
      tags: Array.isArray(detail.tags) ? detail.tags : undefined,
      rightText: detail.episode_right_text,
      episodeCount: detail.episode_cnt,
    };
  } catch {
    return null;
  }
}

const dramaDetailCache = new Map<string, { expiresAt: number; data: DramaDetail }>();
const playbackMetaCache = new Map<string, { expiresAt: number; data: EpisodePlaybackMeta }>();

export async function getDramaDetail(seriesId: string): Promise<DramaDetail> {
  if (!/^\d{10,24}$/.test(seriesId)) {
    throw new Error('Series ID មិនត្រឹមត្រូវ។');
  }

  const cached = dramaDetailCache.get(seriesId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }

  // Fetch series metadata, all episodes (paginated), and web detail enrichment in parallel
  const [seriesRes, webDetail] = await Promise.allSettled([
    withClientRetry((client) => client.getSeries(seriesId)),
    fetchWebDetailFallback(seriesId),
  ]);

  const series: Series | null = seriesRes.status === 'fulfilled' ? seriesRes.value : null;
  const web = webDetail.status === 'fulfilled' ? webDetail.value : null;

  if (!series && !web) {
    throw new Error('រកមិនឃើញរឿងនេះនៅលើ Hongguo ទេ ឬរឿងត្រូវបានដកចេញ។');
  }

  // Paginate through all episodes so we unlock full episode list (not capped at 5)
  const allEpisodes: Episode[] = [];
  let cursor: string | undefined;
  let guard = 0;

  while (guard < 25) {
    guard++;
    const page = await withClientRetry((client) =>
      client.listEpisodes(seriesId, { cursor, pageSize: 200 })
    );
    allEpisodes.push(...page.items);
    if (!page.has_more || !page.cursor || page.items.length === 0) {
      break;
    }
    cursor = page.cursor;
  }

  // Deduplicate by episode id & sort by episode number
  const uniqueMap = new Map<string, DramaEpisode>();
  for (const ep of allEpisodes) {
    if (!uniqueMap.has(ep.id)) {
      uniqueMap.set(ep.id, {
        id: ep.id,
        seriesId: ep.series_id || seriesId,
        number: ep.number,
        title: ep.title || `ភាគទី ${ep.number}`,
        playable: ep.playable,
        vertical: ep.vertical ?? true,
        coverUrl: normalizeCoverUrl(ep.cover_url),
        commentCount: ep.comment_count,
        diggCount: ep.digg_count,
      });
    }
  }

  const episodes = Array.from(uniqueMap.values()).sort((a, b) => a.number - b.number);
  const episodeCount = Math.max(
    episodes.length,
    series?.episode_count || 0,
    web?.episodeCount || 0
  );

  const tags: string[] = [];
  if (series?.category) tags.push(series.category);
  if (web?.tags) {
    for (const t of web.tags) {
      if (!tags.includes(t)) tags.push(t);
    }
  }
  if (series?.subtitles) {
    for (const sub of series.subtitles) {
      if (sub && !tags.includes(sub)) tags.push(sub);
    }
  }

  const statusText =
    series?.status === 1
      ? `ចប់សព្វគ្រប់ (${episodeCount} ភាគ)`
      : series?.status === 0
      ? `កំពុងបន្ត (${episodeCount} ភាគ)`
      : `${episodeCount} ភាគ`;

  let supportedStreams: DramaDetail['supportedStreams'];
  let maxDefinition: string | undefined;
  let maxResolution: string | undefined;

  const sampleEp = episodes.find((e) => e.playable) || episodes[0];
  if (sampleEp) {
    try {
      const meta = await Promise.race([
        getEpisodePlaybackMeta(sampleEp.id),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
      ]);
      if (meta && meta.streams.length > 0) {
        // Deduplicate by definition keeping highest bitrate/size per definition
        const byDef = new Map<string, typeof meta.streams[number]>();
        for (const st of meta.streams) {
          const key = st.definition.toLowerCase();
          const prev = byDef.get(key);
          if (!prev || st.bitrate > prev.bitrate || st.size > prev.size) {
            byDef.set(key, st);
          }
        }
        supportedStreams = Array.from(byDef.values());
        const top = supportedStreams[0];
        maxDefinition = top.definition;
        if (top.width > 0 && top.height > 0) {
          maxResolution = `${top.width}×${top.height}`;
        }
      }
    } catch {
      // Non-fatal: playback meta can still be fetched per episode
    }
  }

  const detail: DramaDetail = {
    id: seriesId,
    title: series?.title || web?.title || `Series ${seriesId}`,
    description: series?.description || web?.description || '',
    coverUrl: web?.coverUrl || normalizeCoverUrl(series?.cover_url),
    episodeCount,
    rightText: series?.right_text || web?.rightText || `全${episodeCount}集`,
    statusText,
    tags: tags.slice(0, 6),
    heat: series?.heat,
    playCount: series?.play_count,
    sourceUrl: `https://hongguoduanju.com/detail?series_id=${seriesId}`,
    episodes,
    supportedStreams,
    maxDefinition,
    maxResolution,
  };

  if (dramaDetailCache.size >= 30) {
    const oldest = dramaDetailCache.keys().next().value;
    if (oldest) dramaDetailCache.delete(oldest);
  }
  dramaDetailCache.set(seriesId, {
    expiresAt: Date.now() + 3 * 60 * 1000,
    data: detail,
  });

  return detail;
}

function selectBestStream(streams: Stream[], requestedQuality: VideoQuality): Stream | null {
  if (!streams || streams.length === 0) return null;

  const playable = streams.filter((s) => Boolean(s.url || s.backup_url));
  if (playable.length === 0) return null;

  const sorted = sortStreamsByQuality(playable);
  const req = (requestedQuality || 'max').trim().toLowerCase();

  // 'max' / 'auto' / 'original': pick highest resolution & bitrate (supports 2K/4K when available)
  if (req === 'max' || req === 'auto' || req === 'original') {
    return sorted[0] || null;
  }

  // Exact definition match
  const exactMatches = sorted.filter((s) => (s.definition || '').trim().toLowerCase() === req);
  if (exactMatches.length > 0) {
    return exactMatches[0];
  }

  // Rank match (e.g. '2k' matches '1440p' and vice-versa), else closest supported <= targetRank
  const targetRank = getStreamRank({ definition: req });
  if (targetRank > 0) {
    const rankMatch = sorted.find((s) => getStreamRank(s) === targetRank);
    if (rankMatch) return rankMatch;
  }
  const closest = sorted.find((s) => getStreamRank(s) <= targetRank);
  return closest || sorted[0] || null;
}

export async function getEpisodePlaybackMeta(episodeId: string): Promise<EpisodePlaybackMeta> {
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(episodeId)) {
    throw new Error('Invalid episode ID.');
  }

  const cached = playbackMetaCache.get(episodeId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }

  const pb = await withClientRetry((client) => client.resolvePlayback(episodeId));

  const sorted = sortStreamsByQuality(pb.playback.streams || []);

  const meta: EpisodePlaybackMeta = {
    episodeId,
    protected: Boolean(pb.playback.protected),
    hasContentKey: Boolean(pb.contentKey?.key),
    streams: sorted.map((s) => ({
      definition: s.definition || `${Math.min(s.width || 1080, s.height || 1920)}p`,
      quality: s.quality || 'normal',
      codec: s.codec || 'h264',
      width: s.width || 1080,
      height: s.height || 1920,
      bitrate: s.bitrate || 0,
      size: s.size || 0,
      protected: Boolean(s.protected),
    })),
  };

  if (playbackMetaCache.size >= 80) {
    const oldest = playbackMetaCache.keys().next().value;
    if (oldest) playbackMetaCache.delete(oldest);
  }
  playbackMetaCache.set(episodeId, {
    expiresAt: Date.now() + 2 * 60 * 1000,
    data: meta,
  });

  return meta;
}

function validateStreamCdnUrl(rawUrl: string): void {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Unsupported video stream protocol.');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('Blocked unsafe stream host.');
  }
}

async function fetchRangeWithRetry(
  url: string,
  start: number,
  end: number,
  retries = 3,
  signal?: AbortSignal
): Promise<Buffer> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < retries; attempt++) {
    if (signal?.aborted) throw new Error('Cancelled');
    try {
      const timeoutSig = AbortSignal.timeout(25000);
      const combinedSig = signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;
      const res = await fetch(url, {
        headers: {
          Range: `bytes=${start}-${end}`,
          'User-Agent': DESKTOP_UA,
        },
        signal: combinedSig,
      });
      if (!res.ok && res.status !== 206) {
        throw new Error(`CDN HTTP ${res.status}`);
      }
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (signal?.aborted) throw new Error('Cancelled');
      lastErr = err;
      await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Range fetch failed');
}

async function downloadMultiThreadBuffer(
  primaryUrl: string,
  backupUrl: string | undefined,
  knownSize: number | undefined,
  requestedThreads: ThreadMode,
  signal?: AbortSignal
): Promise<{ buffer: Buffer; speedMbps: number; threadsUsed: number }> {
  validateStreamCdnUrl(primaryUrl);
  if (backupUrl) validateStreamCdnUrl(backupUrl);

  let activeUrl = primaryUrl;
  let totalBytes = knownSize || 0;
  let supportsRange = totalBytes > 512 * 1024;

  // Skip the extra HEAD round-trip when stream.size is already known from Hongguo metadata
  // (ByteDance VOD CDN supports byte-range requests natively; falls back cleanly on error).
  if (!supportsRange) {
    try {
      const headSig = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(6000)])
        : AbortSignal.timeout(6000);
      const head = await fetch(activeUrl, {
        method: 'HEAD',
        headers: { 'User-Agent': DESKTOP_UA },
        signal: headSig,
      });
      if (head.ok) {
        const cl = Number(head.headers.get('content-length') || '0');
        if (cl > 0) totalBytes = cl;
        supportsRange = (head.headers.get('accept-ranges') || '').toLowerCase().includes('bytes');
      } else if (backupUrl) {
        activeUrl = backupUrl;
      }
    } catch {
      if (signal?.aborted) throw new Error('Cancelled');
      if (backupUrl) activeUrl = backupUrl;
    }
  }

  let threads = 1;
  if (supportsRange && totalBytes > 512 * 1024) {
    if (requestedThreads === 'auto') {
      threads = totalBytes >= 14 * 1024 * 1024 ? 12 : totalBytes >= 5 * 1024 * 1024 ? 8 : 4;
    } else {
      threads = Math.max(1, Math.min(16, requestedThreads));
    }
  }

  const startedAt = Date.now();

  if (threads > 1 && totalBytes > 0) {
    const chunkSize = Math.ceil(totalBytes / threads);
    const ranges = Array.from({ length: threads }, (_, idx) => ({
      start: idx * chunkSize,
      end: Math.min(totalBytes - 1, (idx + 1) * chunkSize - 1),
    })).filter((r) => r.start <= r.end);

    try {
      const parts = await Promise.all(
        ranges.map((r) => fetchRangeWithRetry(activeUrl, r.start, r.end, 3, signal))
      );
      const buffer = Buffer.concat(parts);
      const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
      const speedMbps = Number((((buffer.length * 8) / 1_000_000) / elapsedSec).toFixed(2));
      return { buffer, speedMbps, threadsUsed: ranges.length };
    } catch (err) {
      if (signal?.aborted) throw new Error('Cancelled');
      // Fallback to single stream or backup URL
      if (backupUrl && activeUrl !== backupUrl) {
        activeUrl = backupUrl;
      }
    }
  }

  const fullSig = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(60000)])
    : AbortSignal.timeout(60000);
  const res = await fetch(activeUrl, {
    headers: { 'User-Agent': DESKTOP_UA },
    signal: fullSig,
  });
  if (!res.ok) {
    throw new Error(`មិនអាចទាញយកវីដេអូពី CDN បានទេ (HTTP ${res.status})`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
  const speedMbps = Number((((buffer.length * 8) / 1_000_000) / elapsedSec).toFixed(2));
  return { buffer, speedMbps, threadsUsed: 1 };
}

// Serialize CPU-heavy libx264 encodes (1 active encode using all CPU cores)
// so concurrent episode downloads never thrash CPU, run out of RAM, or stall.
const encodeWaiters: Array<() => void> = [];
let activeEncodes = 0;
const MAX_CONCURRENT_ENCODES = 1;

async function withEncodeSlot<T>(
  signal: AbortSignal | undefined,
  fn: () => Promise<T>
): Promise<T> {
  if (signal?.aborted) throw new Error('Cancelled');

  if (activeEncodes >= MAX_CONCURRENT_ENCODES) {
    await new Promise<void>((resolve, reject) => {
      const onGrant = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        const idx = encodeWaiters.indexOf(onGrant);
        if (idx !== -1) encodeWaiters.splice(idx, 1);
        reject(new Error('Cancelled'));
      };
      encodeWaiters.push(onGrant);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  activeEncodes += 1;
  try {
    return await fn();
  } finally {
    activeEncodes = Math.max(0, activeEncodes - 1);
    const next = encodeWaiters.shift();
    if (next) next();
  }
}

function isAlreadyH264(codec?: string): boolean {
  const c = (codec || '').trim().toLowerCase();
  return c.includes('h264') || c.includes('avc');
}

function computeH264MaxrateKbps(width: number, height: number, sourceBitrateBps: number): number {
  const shortSide = width > 0 && height > 0 ? Math.min(width, height) : Math.max(width, height);
  const srcKbps = sourceBitrateBps > 0 ? Math.round(sourceBitrateBps / 1000) : 0;

  if (shortSide >= 1400) {
    return Math.max(3200, Math.min(5800, srcKbps > 0 ? Math.round(srcKbps * 2.0) : 4500));
  }
  if (shortSide >= 1000) {
    return Math.max(1800, Math.min(3400, srcKbps > 0 ? Math.round(srcKbps * 2.0) : 2400));
  }
  if (shortSide >= 700) {
    return Math.max(1100, Math.min(2000, srcKbps > 0 ? Math.round(srcKbps * 1.9) : 1500));
  }
  return Math.max(700, Math.min(1300, srcKbps > 0 ? Math.round(srcKbps * 1.8) : 950));
}

async function runFfmpegWithProgress(
  args: string[],
  onProgress?: (pct: number) => void,
  signal?: AbortSignal,
  durationHintSec?: number
): Promise<void> {
  if (!ffmpegPath) throw new Error('FFmpeg binary is not available.');
  const bin: string = ffmpegPath;

  await new Promise<void>((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let durationUs =
      durationHintSec && durationHintSec > 0 ? Math.round(durationHintSec * 1_000_000) : 0;
    let stderrTail = '';
    let settled = false;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve();
    };

    const onAbort = () => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore kill error
      }
      finish(new Error('Cancelled'));
    };

    if (signal) {
      if (signal.aborted) {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        return finish(new Error('Cancelled'));
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(new Error('ការបំប្លែងវីដេអូ FFmpeg អស់ពេលកំណត់។'));
    }, 300_000);

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderrTail = (stderrTail + text).slice(-2500);
      if (!durationUs) {
        const m = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
        if (m) {
          const secs = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
          if (secs > 0) durationUs = Math.round(secs * 1_000_000);
        }
      }
    });

    child.stdout.on('data', (chunk: Buffer) => {
      if (!onProgress || !durationUs) return;
      const text = chunk.toString('utf8');
      const matches = text.matchAll(/out_time_us=(\d+)/g);
      let latestUs = 0;
      for (const m of matches) {
        const v = Number(m[1]);
        if (v > latestUs) latestUs = v;
      }
      if (latestUs > 0) {
        const pct = Math.min(99, Math.max(1, Math.round((latestUs / durationUs) * 100)));
        onProgress(pct);
      }
    });

    child.on('error', (err) => {
      finish(err);
    });

    child.on('close', (code) => {
      if (code === 0) finish();
      else finish(new Error(`FFmpeg exited with code ${code}: ${stderrTail.slice(-300)}`));
    });
  });
}

async function processVideoFileWithFfmpeg(
  inPath: string,
  outPath: string,
  opts: {
    decryptionKeyHex?: string;
    transcodeToH264: boolean;
    width: number;
    height: number;
    bitrateBps: number;
    durationSec?: number;
    onProgress?: (pct: number) => void;
    signal?: AbortSignal;
  }
): Promise<void> {
  if (!ffmpegPath) {
    throw new Error('FFmpeg binary is not available.');
  }

  if (opts.decryptionKeyHex && !/^[0-9a-f]{32}$/i.test(opts.decryptionKeyHex)) {
    throw new Error('Invalid decryption key format.');
  }

  const tmpBase = path.resolve(os.tmpdir());
  const resolvedIn = path.resolve(inPath);
  const resolvedOut = path.resolve(outPath);
  if (
    !resolvedIn.startsWith(tmpBase + path.sep) ||
    !resolvedOut.startsWith(tmpBase + path.sep)
  ) {
    throw new Error('Invalid temporary file path.');
  }

  const cpuThreads = Math.max(2, Math.min(8, os.cpus().length || 4));
  const inputArgs = opts.decryptionKeyHex
    ? ['-y', '-nostats', '-progress', 'pipe:1', '-threads', String(cpuThreads), '-decryption_key', opts.decryptionKeyHex, '-i', resolvedIn]
    : ['-y', '-nostats', '-progress', 'pipe:1', '-threads', String(cpuThreads), '-i', resolvedIn];

  if (!opts.transcodeToH264) {
    const copyArgs = [
      ...inputArgs,
      '-map', '0:v:0',
      '-map', '0:a:0?',
      '-c', 'copy',
      '-movflags', '+faststart',
      resolvedOut,
    ];
    await runFfmpegWithProgress(copyArgs, opts.onProgress, opts.signal, opts.durationSec);
    return;
  }

  const maxrateKbps = computeH264MaxrateKbps(opts.width, opts.height, opts.bitrateBps);
  const buildH264Args = (audioArgs: string[]) => [
    ...inputArgs,
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-crf', '23',
    '-maxrate', `${maxrateKbps}k`,
    '-bufsize', `${maxrateKbps * 2}k`,
    '-pix_fmt', 'yuv420p',
    '-profile:v', 'high',
    '-level', '4.1',
    '-x264-params', 'sliced-threads=1:scenecut=0:keyint=90',
    '-threads', String(cpuThreads),
    ...audioArgs,
    '-movflags', '+faststart',
    resolvedOut,
  ];

  await withEncodeSlot(opts.signal, async () => {
    try {
      await runFfmpegWithProgress(
        buildH264Args(['-c:a', 'copy']),
        opts.onProgress,
        opts.signal,
        opts.durationSec
      );
    } catch (err) {
      if (opts.signal?.aborted || (err instanceof Error && err.message === 'Cancelled')) {
        throw err;
      }
      // Fallback: re-encode audio to AAC if source audio stream cannot be copied into MP4
      await runFfmpegWithProgress(
        buildH264Args(['-c:a', 'aac', '-b:a', '128k']),
        opts.onProgress,
        opts.signal,
        opts.durationSec
      );
    }
  });
}

export interface PreparedEpisodeFile {
  filePath: string;
  fileSize: number;
  definition: string;
  codec: string;
  speedMbps: number;
  threadsUsed: number;
  width: number;
  height: number;
}

interface CachedEpisodeEntry {
  expiresAt: number;
  filePath: string;
  fileSize: number;
  definition: string;
  codec: string;
  speedMbps: number;
  threadsUsed: number;
  width: number;
  height: number;
}

// Small disk-backed LRU cache for active preview/download requests (keeps last 3 episodes on disk, zero RAM bloat)
const episodeFileCache = new Map<string, CachedEpisodeEntry>();

function evictCachedEpisode(key: string) {
  const entry = episodeFileCache.get(key);
  if (!entry) return;
  episodeFileCache.delete(key);
  fs.unlink(entry.filePath).catch(() => {});
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of episodeFileCache.entries()) {
    if (now > entry.expiresAt) {
      evictCachedEpisode(key);
    }
  }
}, 60 * 1000).unref();

async function linkOrCopyFile(src: string, dest: string): Promise<void> {
  try {
    await fs.link(src, dest);
  } catch {
    await fs.copyFile(src, dest);
  }
}

export async function prepareEpisodeMp4ToFile(
  episodeId: string,
  destPath: string,
  requestedQuality: VideoQuality = 'max',
  threads: ThreadMode = 'auto',
  onStage?: (
    stage: 'downloading' | 'enhancing',
    pct?: number,
    meta?: {
      definition?: string;
      width?: number;
      height?: number;
      estimatedTotalBytes?: number;
      loadedBytes?: number;
    }
  ) => void,
  signal?: AbortSignal,
  options?: { skipCache?: boolean; targetCodec?: VideoCodec }
): Promise<PreparedEpisodeFile> {
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(episodeId)) {
    throw new Error('Episode ID មិនត្រឹមត្រូវ។');
  }

  const tmpBase = path.resolve(os.tmpdir());
  const resolvedDest = path.resolve(destPath);
  if (!resolvedDest.startsWith(tmpBase + path.sep)) {
    throw new Error('Invalid destination file path.');
  }

  const targetCodec: VideoCodec = options?.targetCodec === 'original' ? 'original' : 'h264';
  const cacheKey = `${episodeId}:${requestedQuality}:${targetCodec}`;

  if (!options?.skipCache) {
    const cached = episodeFileCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      try {
        const st = await fs.stat(cached.filePath);
        if (st.size > 0) {
          await linkOrCopyFile(cached.filePath, resolvedDest);
          onStage?.('enhancing', 100, {
            definition: cached.definition,
            width: cached.width,
            height: cached.height,
            estimatedTotalBytes: st.size,
            loadedBytes: st.size,
          });
          return {
            filePath: resolvedDest,
            fileSize: st.size,
            definition: cached.definition,
            codec: cached.codec,
            speedMbps: cached.speedMbps,
            threadsUsed: cached.threadsUsed,
            width: cached.width,
            height: cached.height,
          };
        }
      } catch {
        evictCachedEpisode(cacheKey);
      }
    }
  }

  onStage?.('downloading', 5);
  const pb: PlaybackResult = await withClientRetry((client) => client.resolvePlayback(episodeId));
  const stream = selectBestStream(pb.playback.streams || [], requestedQuality);

  if (!stream || (!stream.url && !stream.backup_url)) {
    throw new Error('រកមិនឃើញ Stream វីដេអូសម្រាប់ភាគនេះទេ។');
  }

  if (stream.protected && !pb.contentKey?.key) {
    throw new Error(
      pb.contentKeyError?.message || 'មិនអាចដោះសោរ Key សម្រាប់ភាគនេះបានទេ។ សូមសាកល្បងម្ដងទៀត។'
    );
  }

  const primaryUrl = stream.url || stream.backup_url!;
  const backupUrl = stream.url && stream.backup_url ? stream.backup_url : undefined;

  const width = stream.width || 1080;
  const height = stream.height || 1920;
  const resolvedDef = stream.definition || requestedQuality;
  const sourceIsH264 = isAlreadyH264(stream.codec);
  const shouldTranscodeToH264 = targetCodec === 'h264' && !sourceIsH264;
  const estOutputBytes =
    stream.size && stream.size > 0
      ? shouldTranscodeToH264
        ? Math.round(stream.size * 2.1)
        : stream.size
      : 0;

  onStage?.('downloading', 10, {
    definition: resolvedDef,
    width,
    height,
    estimatedTotalBytes: estOutputBytes,
  });

  const { buffer: rawBuffer, speedMbps, threadsUsed } = await downloadMultiThreadBuffer(
    primaryUrl,
    backupUrl,
    stream.size,
    threads,
    signal
  );

  if (signal?.aborted) {
    throw new Error('Cancelled');
  }

  const actualEstBytes = shouldTranscodeToH264
    ? Math.max(estOutputBytes, Math.round(rawBuffer.length * 2.1))
    : rawBuffer.length;

  onStage?.('downloading', 20, {
    definition: resolvedDef,
    width,
    height,
    estimatedTotalBytes: actualEstBytes,
    loadedBytes: rawBuffer.length,
  });

  const needsDecrypt = stream.protected && Boolean(pb.contentKey?.key);
  const needsFfmpeg = needsDecrypt || shouldTranscodeToH264;

  if (!needsFfmpeg) {
    await fs.writeFile(resolvedDest, rawBuffer);
  } else {
    const uid = crypto.randomUUID();
    const inPath = path.resolve(tmpBase, `hg_in_${uid}.mp4`);
    if (!inPath.startsWith(tmpBase + path.sep)) {
      throw new Error('Invalid temporary input path.');
    }
    try {
      await fs.writeFile(inPath, rawBuffer);
      onStage?.('enhancing', 1, {
        definition: resolvedDef,
        width,
        height,
        estimatedTotalBytes: actualEstBytes,
        loadedBytes: 0,
      });
      await processVideoFileWithFfmpeg(inPath, resolvedDest, {
        decryptionKeyHex: needsDecrypt ? pb.contentKey?.key : undefined,
        transcodeToH264: shouldTranscodeToH264,
        width,
        height,
        bitrateBps: stream.bitrate || 0,
        durationSec: pb.playback.duration_seconds,
        onProgress: (pct) => {
          const estLoaded = actualEstBytes > 0 ? Math.round((pct / 100) * actualEstBytes) : 0;
          onStage?.('enhancing', pct, {
            definition: resolvedDef,
            width,
            height,
            estimatedTotalBytes: actualEstBytes,
            loadedBytes: estLoaded,
          });
        },
        signal,
      });
    } finally {
      await fs.unlink(inPath).catch(() => {});
    }
  }

  if (signal?.aborted) {
    await fs.unlink(resolvedDest).catch(() => {});
    throw new Error('Cancelled');
  }

  const stat = await fs.stat(resolvedDest);
  const finalCodec = shouldTranscodeToH264 || sourceIsH264 ? 'h264' : stream.codec || 'hevc';

  const result: PreparedEpisodeFile = {
    filePath: resolvedDest,
    fileSize: stat.size,
    definition: stream.definition || requestedQuality,
    codec: finalCodec,
    speedMbps,
    threadsUsed,
    width,
    height,
  };

  if (!options?.skipCache) {
    if (episodeFileCache.size >= 3) {
      const oldestKey = episodeFileCache.keys().next().value;
      if (oldestKey) evictCachedEpisode(oldestKey);
    }
    const cacheFilePath = path.resolve(tmpBase, `hg_cache_${crypto.randomUUID()}.mp4`);
    if (cacheFilePath.startsWith(tmpBase + path.sep)) {
      try {
        await linkOrCopyFile(resolvedDest, cacheFilePath);
        episodeFileCache.set(cacheKey, {
          expiresAt: Date.now() + 3 * 60 * 1000,
          filePath: cacheFilePath,
          fileSize: stat.size,
          definition: result.definition,
          codec: result.codec,
          speedMbps: result.speedMbps,
          threadsUsed: result.threadsUsed,
          width: result.width,
          height: result.height,
        });
      } catch {
        // non-fatal cache write failure
      }
    }
  }

  return result;
}
