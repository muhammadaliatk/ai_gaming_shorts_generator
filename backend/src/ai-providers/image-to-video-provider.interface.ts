import type { MotionType } from '../video-engine/video-engine.types';

/**
 * Contract every animation backend implements. Paths are *relative to
 * STORAGE_ROOT*; providers never receive or return absolute user paths.
 */
export interface ImageToVideoProvider {
  /** Stable identifier used in AI_PROVIDER_ORDER, e.g. "huggingface-inference" */
  readonly id: string;
  readonly displayName: string;
  /** "ai" = a generative model produced the motion; "cinematic" = FFmpeg/OpenCV camera moves */
  readonly kind: 'ai' | 'cinematic';
  /**
   * local        - runs on this machine
   * official-api - documented, supported API (may still be quota-limited)
   * public-demo  - a public demo (e.g. Gradio Space); NOT a reliable API
   */
  readonly reliability: 'local' | 'official-api' | 'public-demo';

  /** True when the required settings (tokens, ids) are present. Cheap, no network. */
  isConfigured(): boolean;
  checkAvailability(): Promise<ProviderAvailability>;
  /** Starts generation and returns a provider job id. */
  generateVideo(imagePath: string, prompt: string, options: GenerateVideoOptions): Promise<string>;
  getGenerationStatus(jobId: string): Promise<ProviderJobStatus>;
  /** Saves the finished clip to `destPath` (relative storage path) and returns it. */
  downloadGeneratedVideo(jobId: string, destPath: string): Promise<string>;
}

export interface GenerateVideoOptions {
  /** Desired clip length in seconds (AI providers may return shorter clips; they get fitted later) */
  durationSec: number;
  motion: MotionType;
  sceneIndex: number;
  /** Relative storage path where cinematic providers write their output */
  outputPath: string;
  /** Idempotency key so retries re-use in-flight work */
  idempotencyKey: string;
  seed?: number;
}

export interface ProviderAvailability {
  available: boolean;
  configured: boolean;
  reason: string | null;
  checkedAt: string;
}

export type ProviderJobState = 'queued' | 'running' | 'succeeded' | 'failed';

export interface ProviderJobStatus {
  state: ProviderJobState;
  /** 0..1 when the provider reports it, otherwise null */
  progress: number | null;
  message: string | null;
  error?: ProviderError;
}

export type ProviderErrorCode =
  | 'NOT_CONFIGURED'
  | 'UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'QUOTA_EXCEEDED'
  | 'TIMEOUT'
  | 'BAD_OUTPUT'
  | 'UNKNOWN_JOB'
  | 'FAILED';

export class ProviderError extends Error {
  constructor(
    public readonly code: ProviderErrorCode,
    message: string,
    public readonly retryable: boolean,
    public readonly providerId?: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }

  /** Errors after which this provider should not be tried again in the same job. */
  get disablesProvider(): boolean {
    return ['NOT_CONFIGURED', 'UNAVAILABLE', 'RATE_LIMITED', 'QUOTA_EXCEEDED'].includes(this.code);
  }
}

export const IMAGE_TO_VIDEO_PROVIDERS = 'IMAGE_TO_VIDEO_PROVIDERS';
