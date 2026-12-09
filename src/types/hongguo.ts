export type VideoQuality = 'max' | '2k' | '1440p' | '1080p' | '720p' | '540p' | '480p' | '360p' | (string & {});

export type VideoCodec = 'h264' | 'original';

export type ThreadMode = 'auto' | 4 | 8 | 12 | 16;

export interface DramaSummary {
  id: string;
  title: string;
  description: string;
  coverUrl: string;
  episodeCount: number;
  rightText: string;
  tags: string[];
  section?: string;
  rank?: number;
  heatText?: string;
}

export interface RecommendationSection {
  id: string;
  title: string;
  items: DramaSummary[];
}

export interface DramaEpisode {
  id: string;
  seriesId: string;
  number: number;
  title: string;
  playable: boolean;
  vertical: boolean;
  coverUrl?: string;
  commentCount?: number;
  diggCount?: number;
}

export interface DramaDetail {
  id: string;
  title: string;
  description: string;
  coverUrl: string;
  episodeCount: number;
  rightText: string;
  statusText: string;
  tags: string[];
  heat?: number;
  playCount?: number;
  sourceUrl: string;
  episodes: DramaEpisode[];
  supportedStreams?: EpisodeStreamInfo[];
  maxDefinition?: string;
  maxResolution?: string;
}

export interface EpisodeStreamInfo {
  definition: string;
  quality: string;
  codec: string;
  width: number;
  height: number;
  bitrate: number;
  size: number;
  protected: boolean;
}

export interface EpisodePlaybackMeta {
  episodeId: string;
  protected: boolean;
  hasContentKey: boolean;
  streams: EpisodeStreamInfo[];
}

export type DownloadTaskStatus =
  | 'queued'
  | 'resolving'
  | 'downloading'
  | 'decrypting'
  | 'completed'
  | 'error'
  | 'cancelled';

export interface DownloadTask {
  taskId: string;
  seriesId: string;
  seriesTitle: string;
  episodeId: string;
  episodeNumber: number;
  episodeTitle: string;
  quality: VideoQuality;
  codec?: VideoCodec;
  resolvedCodec?: string;
  resolvedResolution?: string;
  threads: ThreadMode;
  status: DownloadTaskStatus;
  stageLabel?: string;
  progress: number; // 0..100
  loadedBytes: number;
  totalBytes: number;
  speedMbps: number;
  error?: string;
  createdAt: number;
}

export type ZipJobStatus = 'building' | 'ready' | 'transferring' | 'downloaded' | 'error' | 'cancelled';

export interface ZipJobProgress {
  jobId: string;
  seriesTitle: string;
  quality: VideoQuality;
  codec?: VideoCodec;
  status: ZipJobStatus;
  completedCount: number;
  totalCount: number;
  failedCount: number;
  currentEpisode: number;
  totalBytes: number;
  speedMbps: number;
  filename: string;
  downloadUrl?: string;
  error?: string;
  downloadedBytes?: number;
  partLabel?: string;
}
