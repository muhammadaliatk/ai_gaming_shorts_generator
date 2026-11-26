import { Inject, Injectable, Logger } from '@nestjs/common';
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

// @gradio/client is ESM-only; load it with a real dynamic import from CommonJS.
type GradioModule = typeof import('@gradio/client');
const importEsm = new Function('s', 'return import(s)') as (s: string) => Promise<GradioModule>;

/**
 * Calls a public Hugging Face **Gradio Space** through the official, documented
 * `@gradio/client` ("Use via API" on the Space page).
 *
 * IMPORTANT: a Space is a public *demo*, not a service with an SLA:
 *  - ZeroGPU Spaces have small per-user daily GPU quotas (an HF token makes the
 *    quota count against *your* account; anonymous quota is smaller).
 *  - Spaces can sleep, queue for minutes, change their API, or disappear.
 *  - Parameter names differ per Space, so they are configured through
 *    GRADIO_PARAMS_TEMPLATE rather than hard-coded.
 * Use it for experimentation; prefer an official API for anything reliable.
 */
@Injectable()
export class GradioSpaceProvider implements ImageToVideoProvider {
  readonly id = 'gradio-space';
  readonly displayName = 'Hugging Face Gradio Space (public demo)';
  readonly kind = 'ai' as const;
  readonly reliability = 'public-demo' as const;

  private readonly logger = new Logger(GradioSpaceProvider.name);
  private readonly tracker = new InMemoryJobTracker(this.id);
  private availabilityCache: { value: ProviderAvailability; expires: number } | null = null;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly storage: StorageService,
  ) {}

  isConfigured(): boolean {
    const g = this.config.ai.gradio;
    return g.enabled && !!g.spaceId && !!g.apiName;
  }

  async checkAvailability(): Promise<ProviderAvailability> {
    if (this.availabilityCache && this.availabilityCache.expires > Date.now()) return this.availabilityCache.value;
    const value = await this.computeAvailability();
    this.availabilityCache = { value, expires: Date.now() + (value.available ? 5 : 1) * 60_000 };
    return value;
  }

  private async computeAvailability(): Promise<ProviderAvailability> {
    const checkedAt = new Date().toISOString();
    const g = this.config.ai.gradio;
    if (!g.enabled) return { available: false, configured: false, reason: 'Disabled (GRADIO_SPACE_ENABLED=false)', checkedAt };
    if (!g.spaceId) return { available: false, configured: false, reason: 'GRADIO_SPACE_ID is not set', checkedAt };
    try {
      this.parseTemplate('x', 'y'); // validate template early
      const headers: Record<string, string> = this.config.ai.hfToken
        ? { authorization: `Bearer ${this.config.ai.hfToken}` }
        : {};
      const res = await fetch(`https://huggingface.co/api/spaces/${encodeURI(g.spaceId)}/runtime`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 404) return { available: false, configured: true, reason: 'Space not found', checkedAt };
      if (res.ok) {
        const rt = (await res.json()) as { stage?: string };
        if (rt.stage && !['RUNNING', 'SLEEPING', 'RUNNING_BUILDING'].includes(rt.stage)) {
          return { available: false, configured: true, reason: `Space is ${rt.stage}`, checkedAt };
        }
      }
      return { available: true, configured: true, reason: null, checkedAt };
    } catch (err) {
      return { available: false, configured: true, reason: (err as Error).message, checkedAt };
    }
  }

  async generateVideo(imagePath: string, prompt: string, o: GenerateVideoOptions): Promise<string> {
    if (!this.isConfigured()) throw new ProviderError('NOT_CONFIGURED', 'Gradio Space provider is not configured', false, this.id);
    const jobId = `gradio-${o.idempotencyKey}`;
    const bytes = await fs.readFile(this.storage.absolute(imagePath));
    const g = this.config.ai.gradio;
    const timeoutMs = this.config.ai.timeoutSec * 1000;

    this.tracker.start(jobId, async (update) => {
      const { Client, handle_file } = await importEsm('@gradio/client');
      const token = this.config.ai.hfToken ? (this.config.ai.hfToken as `hf_${string}`) : undefined;
      let client: Awaited<ReturnType<typeof Client.connect>>;
      try {
        client = await Client.connect(g.spaceId, { hf_token: token });
      } catch (err) {
        throw new ProviderError('UNAVAILABLE', `Could not connect to Space ${g.spaceId}: ${(err as Error).message}`, true, this.id);
      }
      const params = this.parseTemplate(handle_file(new Blob([bytes])), prompt);
      const job = client.submit(g.apiName, params);
      const timer = setTimeout(() => void job.cancel?.(), timeoutMs);
      let data: unknown = null;
      try {
        for await (const ev of job) {
          if (ev.type === 'status') {
            const s = ev as { stage?: string; position?: number; eta?: number; message?: string; queue?: boolean };
            if (s.stage === 'error') throw this.mapStatusError(s.message ?? 'Space returned an error');
            update({
              state: s.stage === 'pending' ? 'queued' : 'running',
              message:
                s.stage === 'pending' && s.position !== undefined
                  ? `Queue position ${s.position}${s.eta ? `, ETA ${Math.round(s.eta)}s` : ''}`
                  : 'Generating on Space',
            });
          } else if (ev.type === 'data') {
            data = (ev as { data: unknown }).data;
            break;
          }
        }
      } finally {
        clearTimeout(timer);
      }
      if (data === null) throw new ProviderError('TIMEOUT', `No result within ${this.config.ai.timeoutSec}s`, true, this.id);
      const url = findFileUrl(data);
      if (!url) throw new ProviderError('BAD_OUTPUT', 'Space result did not contain a video file', true, this.id);
      const res = await fetch(url, {
        headers: this.config.ai.hfToken ? { authorization: `Bearer ${this.config.ai.hfToken}` } : {},
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) throw errorFromHttpStatus(this.id, res.status, `Downloading result failed`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!looksLikeVideo(buf)) throw new ProviderError('BAD_OUTPUT', 'Space did not return a video file', true, this.id);
      return buf;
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

  /** Builds the named-parameter object from GRADIO_PARAMS_TEMPLATE. */
  parseTemplate(image: unknown, prompt: string): Record<string, unknown> {
    let tpl: Record<string, unknown>;
    try {
      tpl = JSON.parse(this.config.ai.gradio.paramsTemplate) as Record<string, unknown>;
    } catch {
      throw new ProviderError('NOT_CONFIGURED', 'GRADIO_PARAMS_TEMPLATE is not valid JSON', false, this.id);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(tpl)) {
      out[k] = v === '{{image}}' ? image : v === '{{prompt}}' ? prompt : v;
    }
    if (!Object.values(tpl).includes('{{image}}')) {
      throw new ProviderError('NOT_CONFIGURED', 'GRADIO_PARAMS_TEMPLATE must contain "{{image}}"', false, this.id);
    }
    return out;
  }

  private mapStatusError(message: string): ProviderError {
    const m = message.toLowerCase();
    if (m.includes('quota') || m.includes('gpu task aborted') || m.includes('exceeded')) {
      return new ProviderError('QUOTA_EXCEEDED', `ZeroGPU quota exceeded: ${message}`, false, this.id);
    }
    if (m.includes('rate')) return new ProviderError('RATE_LIMITED', message, true, this.id);
    return new ProviderError('FAILED', message, true, this.id);
  }
}

/** Finds the first file URL in a Gradio result payload (video components vary by Space). */
export function findFileUrl(data: unknown, depth = 0): string | null {
  if (depth > 5 || data === null || data === undefined) return null;
  if (Array.isArray(data)) {
    for (const item of data) {
      const u = findFileUrl(item, depth + 1);
      if (u) return u;
    }
    return null;
  }
  if (typeof data === 'object') {
    const o = data as Record<string, unknown>;
    if (typeof o.url === 'string' && /^https?:\/\//.test(o.url)) return o.url;
    for (const key of ['video', 'value', 'file']) {
      const u = findFileUrl(o[key], depth + 1);
      if (u) return u;
    }
  }
  return null;
}
