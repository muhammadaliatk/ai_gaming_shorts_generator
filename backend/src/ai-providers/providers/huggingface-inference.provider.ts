import { Inject, Injectable, Logger } from '@nestjs/common';
import { InferenceClient } from '@huggingface/inference';
import { promises as fs } from 'fs';
import { StorageService } from '../../common/storage/storage.service';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import {
  GenerateVideoOptions,
  ImageToVideoProvider,
  ProviderAvailability,
  ProviderError,
  ProviderJobStatus,
} from '../image-to-video-provider.interface';
import { errorFromHttpStatus, InMemoryJobTracker, looksLikeVideo } from './job-tracker';

interface ProviderMappingEntry {
  provider?: string;
  status?: string;
  task?: string;
}

/**
 * Hugging Face **Inference Providers** (official, documented router API) using
 * the `image-to-video` task from @huggingface/inference.
 *
 * Requirements / limits (as of this writing):
 *  - Needs HF_TOKEN (free account token) and HF_I2V_ENABLED=true.
 *  - Requests are billed against the account's Inference Providers credits.
 *    Free accounts receive a very small monthly credit, so expect only a few
 *    clips before HTTP 402 (credits exhausted). PRO / pay-as-you-go accounts
 *    get more. This app never assumes it is unlimited.
 */
@Injectable()
export class HuggingFaceInferenceProvider implements ImageToVideoProvider {
  readonly id = 'huggingface-inference';
  readonly displayName = 'Hugging Face Inference Providers (image-to-video)';
  readonly kind = 'ai' as const;
  readonly reliability = 'official-api' as const;

  private readonly logger = new Logger(HuggingFaceInferenceProvider.name);
  private readonly tracker = new InMemoryJobTracker(this.id);
  private availabilityCache: { value: ProviderAvailability; expires: number } | null = null;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly storage: StorageService,
  ) {}

  isConfigured(): boolean {
    return this.config.ai.hfInference.enabled && !!this.config.ai.hfToken && !!this.config.ai.hfInference.model;
  }

  async checkAvailability(): Promise<ProviderAvailability> {
    if (this.availabilityCache && this.availabilityCache.expires > Date.now()) return this.availabilityCache.value;
    const value = await this.computeAvailability();
    this.availabilityCache = { value, expires: Date.now() + (value.available ? 5 : 1) * 60_000 };
    return value;
  }

  private async computeAvailability(): Promise<ProviderAvailability> {
    const checkedAt = new Date().toISOString();
    const { enabled, model } = this.config.ai.hfInference;
    if (!enabled) return { available: false, configured: false, reason: 'Disabled (HF_I2V_ENABLED=false)', checkedAt };
    if (!this.config.ai.hfToken) return { available: false, configured: false, reason: 'HF_TOKEN is not set', checkedAt };

    const headers = { authorization: `Bearer ${this.config.ai.hfToken}` };
    try {
      const who = await fetch('https://huggingface.co/api/whoami-v2', { headers, signal: AbortSignal.timeout(8000) });
      if (who.status === 401) return { available: false, configured: true, reason: 'HF_TOKEN was rejected', checkedAt };
      const res = await fetch(
        `https://huggingface.co/api/models/${encodeURI(model)}?expand[]=inferenceProviderMapping`,
        { headers, signal: AbortSignal.timeout(8000) },
      );
      if (!res.ok) return { available: false, configured: true, reason: `Model lookup failed (${res.status})`, checkedAt };
      const body = (await res.json()) as { inferenceProviderMapping?: Record<string, ProviderMappingEntry> | ProviderMappingEntry[] };
      const raw = body.inferenceProviderMapping ?? {};
      const entries: ProviderMappingEntry[] = Array.isArray(raw)
        ? raw
        : Object.entries(raw).map(([provider, v]) => ({ provider, ...v }));
      const live = entries.filter((e) => e.task === 'image-to-video' && e.status !== 'staging');
      const wanted = this.config.ai.hfInference.provider;
      const match = wanted === 'auto' ? live : live.filter((e) => e.provider === wanted);
      if (!match.length) {
        return {
          available: false,
          configured: true,
          reason: `No live Inference Provider serves ${model} for image-to-video${wanted !== 'auto' ? ` via ${wanted}` : ''}`,
          checkedAt,
        };
      }
      return { available: true, configured: true, reason: null, checkedAt };
    } catch (err) {
      return { available: false, configured: true, reason: `Hugging Face unreachable: ${(err as Error).message}`, checkedAt };
    }
  }

  async generateVideo(imagePath: string, prompt: string, o: GenerateVideoOptions): Promise<string> {
    if (!this.isConfigured()) throw new ProviderError('NOT_CONFIGURED', 'Hugging Face provider is not configured', false, this.id);
    const jobId = `hf-${o.idempotencyKey}`;
    const bytes = await fs.readFile(this.storage.absolute(imagePath));
    const { model, provider } = this.config.ai.hfInference;
    const timeoutMs = this.config.ai.timeoutSec * 1000;

    this.tracker.start(jobId, async (update) => {
      update({ state: 'running', message: `Generating with ${model}` });
      const client = new InferenceClient(this.config.ai.hfToken);
      try {
        const blob = await client.imageToVideo(
          {
            model,
            provider: provider as never,
            inputs: new Blob([bytes]),
            parameters: { prompt },
          },
          { signal: AbortSignal.timeout(timeoutMs) },
        );
        const buf = Buffer.from(await blob.arrayBuffer());
        if (!looksLikeVideo(buf)) throw new ProviderError('BAD_OUTPUT', 'Provider did not return a video file', true, this.id);
        return buf;
      } catch (err) {
        throw this.mapError(err);
      }
    });
    return jobId;
  }

  async getGenerationStatus(jobId: string): Promise<ProviderJobStatus> {
    return this.tracker.status(jobId);
  }

  async downloadGeneratedVideo(jobId: string, destPath: string): Promise<string> {
    await this.storage.writeFile(destPath, this.tracker.take(jobId));
    return destPath;
  }

  private mapError(err: unknown): ProviderError {
    if (err instanceof ProviderError) return err;
    const e = err as Error & { httpResponse?: { status?: number }; name: string };
    if (e.name === 'TimeoutError' || e.name === 'AbortError') {
      return new ProviderError('TIMEOUT', `Timed out after ${this.config.ai.timeoutSec}s`, true, this.id);
    }
    this.logger.warn(`HF image-to-video failed: ${e.message}`);
    return errorFromHttpStatus(this.id, e.httpResponse?.status, e.message);
  }
}
