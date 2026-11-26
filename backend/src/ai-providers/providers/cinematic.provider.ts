import { Injectable } from '@nestjs/common';
import { StorageService } from '../../common/storage/storage.service';
import { EngineError, VideoEngineClient } from '../../video-engine/video-engine.client';
import { ClipResult } from '../../video-engine/video-engine.types';
import {
  GenerateVideoOptions,
  ImageToVideoProvider,
  ProviderAvailability,
  ProviderError,
  ProviderJobStatus,
} from '../image-to-video-provider.interface';

/**
 * Local "cinematic" animation: Ken Burns zoom / pan camera moves rendered by
 * the Python engine (OpenCV + FFmpeg). This is NOT generative AI and is always
 * labelled as cinematic in job reports.
 */
@Injectable()
export class CinematicAnimationProvider implements ImageToVideoProvider {
  readonly id = 'cinematic';
  readonly displayName = 'Cinematic camera motion (local, FFmpeg/OpenCV)';
  readonly kind = 'cinematic' as const;
  readonly reliability = 'local' as const;

  constructor(
    private readonly engine: VideoEngineClient,
    private readonly storage: StorageService,
  ) {}

  isConfigured(): boolean {
    return true;
  }

  async checkAvailability(): Promise<ProviderAvailability> {
    const checkedAt = new Date().toISOString();
    try {
      const h = await this.engine.health();
      return {
        available: h.ffmpeg.available,
        configured: true,
        reason: h.ffmpeg.available ? null : 'FFmpeg not found by the video engine',
        checkedAt,
      };
    } catch (err) {
      return { available: false, configured: true, reason: (err as Error).message, checkedAt };
    }
  }

  async generateVideo(imagePath: string, _prompt: string, o: GenerateVideoOptions): Promise<string> {
    try {
      const task = await this.engine.startTask<ClipResult>('cinematic-clip', o.idempotencyKey, {
        imagePath,
        outputPath: o.outputPath,
        duration: o.durationSec,
        motion: o.motion,
        seed: o.seed ?? o.sceneIndex,
      });
      return task.id;
    } catch (err) {
      throw this.wrap(err);
    }
  }

  async getGenerationStatus(jobId: string): Promise<ProviderJobStatus> {
    try {
      const t = await this.engine.getTask<ClipResult>(jobId);
      return {
        state: t.status,
        progress: t.progress,
        message: t.message,
        error: t.error ? new ProviderError('FAILED', t.error.message, t.error.retryable, this.id) : undefined,
      };
    } catch (err) {
      throw this.wrap(err);
    }
  }

  async downloadGeneratedVideo(jobId: string, destPath: string): Promise<string> {
    const t = await this.engine.getTask<ClipResult>(jobId);
    if (t.status !== 'succeeded' || !t.result) {
      throw new ProviderError('BAD_OUTPUT', 'Cinematic clip is not finished', true, this.id);
    }
    // The engine already wrote the clip locally; verify it really exists.
    if (t.result.path !== destPath || !(await this.storage.exists(destPath))) {
      throw new ProviderError('BAD_OUTPUT', `Cinematic clip missing at ${destPath}`, true, this.id);
    }
    return destPath;
  }

  private wrap(err: unknown): ProviderError {
    if (err instanceof ProviderError) return err;
    if (err instanceof EngineError) {
      return new ProviderError(err.code === 'ENGINE_UNAVAILABLE' ? 'UNAVAILABLE' : 'FAILED', err.message, err.retryable, this.id);
    }
    return new ProviderError('FAILED', (err as Error).message, true, this.id);
  }
}
