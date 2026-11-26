/** Types mirroring the Python video engine's HTTP contract (video-engine/app/schemas.py). */

export type EngineTaskStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export interface EngineErrorInfo {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export interface EngineTask<TResult = unknown> {
  id: string;
  type: string;
  status: EngineTaskStatus;
  progress: number; // 0..1
  message: string | null;
  result: TResult | null;
  error: EngineErrorInfo | null;
}

export interface WordTiming {
  start: number;
  end: number;
  word: string;
  probability?: number;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  words: WordTiming[];
}

export interface VoiceAnalysisResult {
  durationSec: number;
  normalizedAudioPath: string;
  language: string;
  segments: TranscriptSegment[];
  speechDetected: boolean;
  whisperModel: string;
}

export type MotionType = 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right' | 'pan_up' | 'pan_down';

export interface ScenePlan {
  index: number;
  start: number;
  end: number;
  duration: number;
  /** Clip length including the transition overlap with the next scene */
  clipDuration: number;
  motion: MotionType;
  imagePath: string;
  width: number;
  height: number;
}

export interface PrepareImagesResult {
  scenes: ScenePlan[];
  transitionDuration: number;
  totalDuration: number;
  boundarySource: 'speech' | 'equal';
}

export interface ClipResult {
  path: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
}

export interface SubtitleCue {
  index: number;
  start: number;
  end: number;
  text: string;
}

export interface SubtitlesResult {
  cues: SubtitleCue[];
  srtPath: string;
  overlayListPath: string | null;
}

export interface ComposeResult {
  outputPath: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string;
  hasMusic: boolean;
  musicSource: string | null;
}

export interface ProbeResult {
  durationSec: number | null;
  hasAudio: boolean;
  hasVideo: boolean;
  width: number | null;
  height: number | null;
}

export interface EngineHealth {
  status: 'ok' | 'degraded';
  ffmpeg: { available: boolean; path: string | null; version: string | null };
  whisper: { model: string; loaded: boolean };
  activeTasks: number;
}
