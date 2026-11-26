import { Inject, Injectable, Logger } from '@nestjs/common';
import { AnimationMode, GameCategory } from '@prisma/client';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { EngineError, VideoEngineClient } from '../video-engine/video-engine.client';
import { ClipResult, ScenePlan } from '../video-engine/video-engine.types';
import {
  IMAGE_TO_VIDEO_PROVIDERS,
  ImageToVideoProvider,
  ProviderAvailability,
  ProviderError,
} from './image-to-video-provider.interface';
import { CinematicAnimationProvider } from './providers/cinematic.provider';

export interface SceneAnimationResult {
  sceneIndex: number;
  /** Relative path of the normalized 1080x1920 clip used in the final render */
  clipPath: string;
  providerId: string;
  /** What actually produced the motion. Never "ai" unless a generative model did. */
  kind: 'ai' | 'cinematic';
  fallbackFrom?: string;
  fallbackReason?: string;
}

export interface AnimateScenesInput {
  mode: AnimationMode;
  category: GameCategory;
  scenes: ScenePlan[];
  /** Relative work directory, e.g. temp/{projectId}/{jobId} */
  workDir: string;
  jobId: string;
  /** progress for the whole stage: 0..1 */
  onProgress: (fraction: number, message: string) => Promise<void>;
}

export class AnimationFailedError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
  ) {
    super(message);
  }
}

export interface ProviderInfo {
  id: string;
  displayName: string;
  kind: 'ai' | 'cinematic';
  reliability: string;
  configured: boolean;
  available: boolean;
  reason: string | null;
  checkedAt: string;
}

const CATEGORY_PROMPTS: Record<GameCategory, string> = {
  GTA: 'open-world crime action game scene, cars and city lights',
  PUBG: 'battle royale shooter scene, tactical soldiers, dust and gunfire',
  MINECRAFT: 'blocky voxel sandbox world, gentle ambient movement',
  FORTNITE: 'colorful cartoon battle royale scene, energetic action',
  CALL_OF_DUTY: 'military first-person shooter scene, explosions and smoke',
  RACING: 'high-speed racing game scene, motion blur, speeding cars',
  VALORANT: 'tactical hero shooter scene, stylized abilities and effects',
  APEX_LEGENDS: 'sci-fi battle royale scene, legends in action',
  FREE_FIRE: 'mobile battle royale scene, fast-paced action',
  OTHER: 'video game scene',
};

export function buildPrompt(category: GameCategory): string {
  return (
    `Cinematic gameplay animation of a ${CATEGORY_PROMPTS[category]}. ` +
    'Smooth natural motion, dynamic camera movement, keep the original composition and art style, high detail.'
  );
}

const POLL_MS = 3000;

/**
 * Decides, per scene, which provider animates the image and applies the
 * fallback policy:
 *   CINEMATIC -> cinematic only
 *   AI        -> AI providers only; the job fails if none can produce a clip
 *   BOTH      -> try AI providers, fall back to cinematic per scene
 * Every scene result records what really produced it.
 */
@Injectable()
export class AnimationOrchestrator {
  private readonly logger = new Logger(AnimationOrchestrator.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(IMAGE_TO_VIDEO_PROVIDERS) private readonly aiProviders: ImageToVideoProvider[],
    private readonly cinematic: CinematicAnimationProvider,
    private readonly engine: VideoEngineClient,
  ) {}

  /** AI providers in configured priority order. */
  orderedAiProviders(): ImageToVideoProvider[] {
    const order = this.config.ai.providerOrder;
    return [...this.aiProviders].sort((a, b) => rank(order, a.id) - rank(order, b.id)).filter((p) => order.includes(p.id));
  }

  async listProviders(): Promise<ProviderInfo[]> {
    const all: ImageToVideoProvider[] = [this.cinematic, ...this.aiProviders];
    return Promise.all(
      all.map(async (p) => {
        const a: ProviderAvailability = await p.checkAvailability().catch((err: Error) => ({
          available: false,
          configured: p.isConfigured(),
          reason: err.message,
          checkedAt: new Date().toISOString(),
        }));
        return {
          id: p.id,
          displayName: p.displayName,
          kind: p.kind,
          reliability: p.reliability,
          configured: a.configured,
          available: a.available,
          reason: a.reason,
          checkedAt: a.checkedAt,
        };
      }),
    );
  }

  /** AI providers that are configured and currently report available. */
  async availableAiProviders(): Promise<ImageToVideoProvider[]> {
    const result: ImageToVideoProvider[] = [];
    for (const p of this.orderedAiProviders()) {
      if (!p.isConfigured()) continue;
      const a = await p.checkAvailability().catch(() => null);
      if (a?.available) result.push(p);
    }
    return result;
  }

  async animateScenes(input: AnimateScenesInput): Promise<SceneAnimationResult[]> {
    const { mode, scenes } = input;
    const prompt = buildPrompt(input.category);
    let aiCandidates = mode === AnimationMode.CINEMATIC ? [] : await this.availableAiProviders();

    if (mode === AnimationMode.AI && aiCandidates.length === 0) {
      throw new AnimationFailedError(
        'AI_PROVIDER_UNAVAILABLE',
        'AI animation was requested but no AI image-to-video provider is configured and available. ' +
          'Configure one (see README "AI providers") or choose "Cinematic" or "Both".',
        false,
      );
    }
    const unavailableReason = mode === AnimationMode.BOTH && aiCandidates.length === 0
      ? 'No AI provider configured/available'
      : undefined;

    const results: SceneAnimationResult[] = [];
    for (const scene of scenes) {
      const base = scene.index / scenes.length;
      const span = 1 / scenes.length;
      const report = (f: number, msg: string) => input.onProgress(base + span * Math.min(1, Math.max(0, f)), msg);

      let lastAiError: ProviderError | undefined;
      let produced: SceneAnimationResult | undefined;

      for (const provider of aiCandidates) {
        try {
          produced = await this.animateWithAi(provider, scene, prompt, input, report);
          break;
        } catch (err) {
          const pe = err instanceof ProviderError ? err : new ProviderError('FAILED', (err as Error).message, true, provider.id);
          lastAiError = pe;
          this.logger.warn(`Scene ${scene.index + 1}: ${provider.id} failed (${pe.code}): ${pe.message}`);
          if (pe.disablesProvider) {
            // Circuit breaker: don't burn time/quota on this provider for the remaining scenes.
            aiCandidates = aiCandidates.filter((p) => p !== provider);
          }
        }
      }

      if (!produced) {
        if (mode === AnimationMode.AI) {
          throw new AnimationFailedError(
            lastAiError?.code === 'RATE_LIMITED' ? 'AI_RATE_LIMITED' : 'AI_GENERATION_FAILED',
            `AI animation failed for scene ${scene.index + 1}: ${lastAiError?.message ?? 'no provider left'}`,
            lastAiError?.retryable ?? false,
          );
        }
        produced = await this.animateCinematic(scene, input, report);
        if (mode === AnimationMode.BOTH) {
          produced.fallbackFrom = lastAiError?.providerId ?? 'ai';
          produced.fallbackReason = lastAiError ? `${lastAiError.code}: ${lastAiError.message}` : unavailableReason;
        }
      }
      results.push(produced);
      await report(1, `Scene ${scene.index + 1}/${scenes.length} animated (${produced.kind === 'ai' ? produced.providerId : 'cinematic'})`);
    }
    return results;
  }

  private async animateCinematic(
    scene: ScenePlan,
    input: AnimateScenesInput,
    report: (f: number, msg: string) => Promise<void>,
  ): Promise<SceneAnimationResult> {
    const outputPath = `${input.workDir}/scene-${scene.index}-cinematic.mp4`;
    const path = await this.runProvider(this.cinematic, scene, '', outputPath, input, report, 'cinematic motion');
    return { sceneIndex: scene.index, clipPath: path, providerId: this.cinematic.id, kind: 'cinematic' };
  }

  private async animateWithAi(
    provider: ImageToVideoProvider,
    scene: ScenePlan,
    prompt: string,
    input: AnimateScenesInput,
    report: (f: number, msg: string) => Promise<void>,
  ): Promise<SceneAnimationResult> {
    const rawPath = `${input.workDir}/scene-${scene.index}-ai-raw.mp4`;
    const sub = (f: number, m: string) => report(f * 0.85, m);
    await this.runProvider(provider, scene, prompt, rawPath, input, sub, provider.displayName);

    // Normalize the AI clip (any size/fps/length) to 1080x1920@30 with the scene's length.
    const fittedPath = `${input.workDir}/scene-${scene.index}-ai.mp4`;
    try {
      const fit = await this.engine.runTask<ClipResult>(
        'fit-clip',
        { inputPath: rawPath, outputPath: fittedPath, duration: scene.clipDuration },
        {
          key: `${input.jobId}:fit:${scene.index}`,
          timeoutMs: 10 * 60_000,
          onProgress: (f) => report(0.85 + f * 0.15, `Scene ${scene.index + 1}: fitting AI clip to 9:16`),
        },
      );
      return { sceneIndex: scene.index, clipPath: fit.path, providerId: provider.id, kind: 'ai' };
    } catch (err) {
      const e = err as EngineError;
      throw new ProviderError('BAD_OUTPUT', `AI clip could not be processed: ${e.message}`, e.retryable ?? true, provider.id);
    }
  }

  /** Generic start -> poll -> download loop shared by every provider. */
  private async runProvider(
    provider: ImageToVideoProvider,
    scene: ScenePlan,
    prompt: string,
    destPath: string,
    input: AnimateScenesInput,
    report: (f: number, msg: string) => Promise<void>,
    label: string,
  ): Promise<string> {
    const timeoutMs =
      provider.kind === 'cinematic' ? 10 * 60_000 : this.config.ai.timeoutSec * 1000 + 60_000;
    const deadline = Date.now() + timeoutMs;
    const jobRef = await provider.generateVideo(scene.imagePath, prompt, {
      durationSec: scene.clipDuration,
      motion: scene.motion,
      sceneIndex: scene.index,
      outputPath: destPath,
      idempotencyKey: `${input.jobId}:${provider.id}:${scene.index}`,
      seed: scene.index,
    });
    const pollMs = provider.kind === 'cinematic' ? 700 : POLL_MS;
    for (;;) {
      const st = await provider.getGenerationStatus(jobRef);
      if (st.state === 'succeeded') break;
      if (st.state === 'failed') {
        throw st.error ?? new ProviderError('FAILED', st.message ?? 'Generation failed', true, provider.id);
      }
      if (Date.now() > deadline) {
        throw new ProviderError('TIMEOUT', `${provider.displayName} timed out after ${Math.round(timeoutMs / 1000)}s`, true, provider.id);
      }
      await report(st.progress ?? 0, `Scene ${scene.index + 1}: ${st.message ?? label}`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
    return provider.downloadGeneratedVideo(jobRef, destPath);
  }
}

function rank(order: string[], id: string): number {
  const i = order.indexOf(id);
  return i === -1 ? Number.MAX_SAFE_INTEGER : i;
}
