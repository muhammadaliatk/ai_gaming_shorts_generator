export type AnimationMode = 'AI' | 'CINEMATIC' | 'BOTH';
export type ProjectStatus = 'DRAFT' | 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
export type JobStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
export type JobStage =
  | 'QUEUED'
  | 'ANALYZING_VOICE'
  | 'PROCESSING_IMAGES'
  | 'GENERATING_ANIMATIONS'
  | 'CREATING_SUBTITLES'
  | 'RENDERING'
  | 'COMPLETED'
  | 'FAILED';

export type GameCategory =
  | 'GTA'
  | 'PUBG'
  | 'MINECRAFT'
  | 'FORTNITE'
  | 'CALL_OF_DUTY'
  | 'RACING'
  | 'VALORANT'
  | 'APEX_LEGENDS'
  | 'FREE_FIRE'
  | 'OTHER';

export interface Asset {
  id: string;
  kind: 'IMAGE' | 'AUDIO';
  slot: number;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  url: string;
  createdAt: string;
}

export interface SceneReportEntry {
  scene: number;
  kind: 'ai' | 'cinematic';
  provider: string;
  fallbackFrom: string | null;
  fallbackReason: string | null;
  start: number;
  end: number;
  motion: string | null;
}

export interface Job {
  id: string;
  projectId: string;
  status: JobStatus;
  stage: JobStage;
  progress: number;
  stageMessage: string | null;
  animationMode: AnimationMode;
  attempts: number;
  sceneReport: SceneReportEntry[] | null;
  warnings: string[];
  error: { code: string; message: string; details?: Record<string, unknown> } | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Video {
  id: string;
  projectId: string;
  jobId: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string;
  animationSummary: { ai: number; cinematic: number; providers: string[]; musicSource: string | null };
  voiceDuration: number | null;
  hasMusic: boolean;
  hasSubtitles: boolean;
  transcript: { start: number; end: number; text: string }[] | null;
  streamUrl: string;
  downloadUrl: string;
  subtitlesUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  category: GameCategory;
  animationMode: AnimationMode;
  durationSeconds: number;
  backgroundMusic: boolean;
  subtitlesEnabled: boolean;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
  images: Asset[];
  audio: Asset | null;
  latestJob: Job | null;
  video: Video | null;
  thumbnailUrl: string | null;
}

export interface DashboardStats {
  totalProjects: number;
  completedVideos: number;
  processingVideos: number;
  failedVideos: number;
  drafts: number;
  recentProjects: Project[];
}

export interface ProviderInfo {
  id: string;
  displayName: string;
  kind: 'ai' | 'cinematic';
  reliability: 'local' | 'official-api' | 'public-demo';
  configured: boolean;
  available: boolean;
  reason: string | null;
}

export interface Health {
  status: 'ok' | 'degraded' | 'down';
  services: {
    database: { up: boolean };
    redis: { up: boolean };
    videoEngine: { up: boolean; error?: string; whisperModel?: string };
  };
}

export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: { errors?: string[]; problems?: string[]; [k: string]: unknown };
}
