import { AnimationMode, GameCategory } from '@prisma/client';
import { buildConfig } from '../config/configuration';
import { VideoEngineClient } from '../video-engine/video-engine.client';
import { ScenePlan } from '../video-engine/video-engine.types';
import { AnimationFailedError, AnimationOrchestrator, buildPrompt } from './animation-orchestrator.service';
import {
  GenerateVideoOptions,
  ImageToVideoProvider,
  ProviderAvailability,
  ProviderError,
  ProviderJobStatus,
} from './image-to-video-provider.interface';
import { CinematicAnimationProvider } from './providers/cinematic.provider';

type Behaviour = 'ok' | ProviderError;

/** Scriptable fake provider: behaviour per call, in order. */
class FakeProvider implements ImageToVideoProvider {
  readonly displayName: string;
  readonly reliability = 'official-api' as const;
  calls: GenerateVideoOptions[] = [];
  private jobs = new Map<string, ProviderJobStatus>();

  constructor(
    readonly id: string,
    readonly kind: 'ai' | 'cinematic',
    private behaviours: Behaviour[],
    private availability = true,
  ) {
    this.displayName = id;
  }
  isConfigured() {
    return true;
  }
  async checkAvailability(): Promise<ProviderAvailability> {
    return { available: this.availability, configured: true, reason: null, checkedAt: '' };
  }
  async generateVideo(_img: string, _prompt: string, o: GenerateVideoOptions) {
    this.calls.push(o);
    const b = this.behaviours[Math.min(this.calls.length - 1, this.behaviours.length - 1)];
    const id = `${this.id}-${this.calls.length}`;
    this.jobs.set(
      id,
      b === 'ok'
        ? { state: 'succeeded', progress: 1, message: null }
        : { state: 'failed', progress: null, message: b.message, error: b },
    );
    return id;
  }
  async getGenerationStatus(jobId: string) {
    return this.jobs.get(jobId)!;
  }
  async downloadGeneratedVideo(_jobId: string, dest: string) {
    return dest;
  }
}

const scenes: ScenePlan[] = Array.from({ length: 5 }, (_, i) => ({
  index: i,
  start: i * 12,
  end: (i + 1) * 12,
  duration: 12,
  clipDuration: 12.6,
  motion: 'zoom_in',
  imagePath: `temp/x/img-${i}.png`,
  width: 1920,
  height: 1080,
}));

function setup(ai: FakeProvider[], order = ['a1', 'a2']) {
  const config = buildConfig();
  config.ai.providerOrder = order;
  const engine = {
    runTask: jest.fn(async (_type: string, payload: { outputPath: string }) => ({ path: payload.outputPath })),
  } as unknown as VideoEngineClient;
  const cinematic = new FakeProvider('cinematic', 'cinematic', ['ok']);
  const orch = new AnimationOrchestrator(config, ai, cinematic as unknown as CinematicAnimationProvider, engine);
  return { orch, cinematic, engine };
}

const run = (orch: AnimationOrchestrator, mode: AnimationMode) =>
  orch.animateScenes({
    mode,
    category: GameCategory.GTA,
    scenes,
    workDir: 'temp/p/j',
    jobId: 'job-a1',
    onProgress: async () => undefined,
  });

describe('AnimationOrchestrator', () => {
  it('CINEMATIC mode never calls AI providers', async () => {
    const a1 = new FakeProvider('a1', 'ai', ['ok']);
    const { orch, cinematic } = setup([a1]);
    const res = await run(orch, AnimationMode.CINEMATIC);
    expect(a1.calls).toHaveLength(0);
    expect(cinematic.calls).toHaveLength(5);
    expect(res.every((r) => r.kind === 'cinematic' && !r.fallbackFrom)).toBe(true);
  });

  it('AI mode uses the AI provider and fits each clip', async () => {
    const a1 = new FakeProvider('a1', 'ai', ['ok']);
    const { orch, engine } = setup([a1]);
    const res = await run(orch, AnimationMode.AI);
    expect(res.every((r) => r.kind === 'ai' && r.providerId === 'a1')).toBe(true);
    expect((engine.runTask as jest.Mock).mock.calls.filter((c) => c[0] === 'fit-clip')).toHaveLength(5);
  });

  it('AI mode fails clearly when no AI provider is available', async () => {
    const { orch } = setup([new FakeProvider('a1', 'ai', ['ok'], false)]);
    await expect(run(orch, AnimationMode.AI)).rejects.toMatchObject({ code: 'AI_PROVIDER_UNAVAILABLE', retryable: false });
  });

  it('AI mode fails (does not silently use cinematic) when generation fails', async () => {
    const a1 = new FakeProvider('a1', 'ai', [new ProviderError('FAILED', 'model crashed', true, 'a1')]);
    const { orch, cinematic } = setup([a1]);
    await expect(run(orch, AnimationMode.AI)).rejects.toBeInstanceOf(AnimationFailedError);
    expect(cinematic.calls).toHaveLength(0);
  });

  it('BOTH mode falls back to cinematic per scene and records why', async () => {
    const a1 = new FakeProvider('a1', 'ai', ['ok', new ProviderError('TIMEOUT', 'too slow', true, 'a1'), 'ok']);
    const { orch } = setup([a1]);
    const res = await run(orch, AnimationMode.BOTH);
    expect(res.map((r) => r.kind)).toEqual(['ai', 'cinematic', 'ai', 'ai', 'ai']);
    expect(res[1]).toMatchObject({ fallbackFrom: 'a1', providerId: 'cinematic' });
    expect(res[1].fallbackReason).toContain('TIMEOUT');
  });

  it('BOTH mode stops calling a provider after a quota error (circuit breaker)', async () => {
    const a1 = new FakeProvider('a1', 'ai', [new ProviderError('QUOTA_EXCEEDED', 'no credits', false, 'a1')]);
    const { orch, cinematic } = setup([a1]);
    const res = await run(orch, AnimationMode.BOTH);
    expect(a1.calls).toHaveLength(1);
    expect(cinematic.calls).toHaveLength(5);
    expect(res.every((r) => r.kind === 'cinematic' && r.fallbackFrom)).toBe(true);
  });

  it('tries the next AI provider in priority order before falling back', async () => {
    const a1 = new FakeProvider('a1', 'ai', [new ProviderError('RATE_LIMITED', '429', true, 'a1')]);
    const a2 = new FakeProvider('a2', 'ai', ['ok']);
    const { orch, cinematic } = setup([a2, a1], ['a1', 'a2']);
    const res = await run(orch, AnimationMode.BOTH);
    expect(res.every((r) => r.providerId === 'a2' && r.kind === 'ai')).toBe(true);
    expect(a1.calls).toHaveLength(1); // disabled after rate limit
    expect(cinematic.calls).toHaveLength(0);
  });

  it('BOTH mode with no AI providers is fully cinematic and labelled as fallback', async () => {
    const { orch } = setup([]);
    const res = await run(orch, AnimationMode.BOTH);
    expect(res.every((r) => r.kind === 'cinematic')).toBe(true);
    expect(res[0].fallbackReason).toMatch(/No AI provider/);
  });

  it('builds category-specific prompts', () => {
    expect(buildPrompt(GameCategory.MINECRAFT)).toMatch(/voxel/);
    expect(buildPrompt(GameCategory.RACING)).toMatch(/racing/);
  });
});
