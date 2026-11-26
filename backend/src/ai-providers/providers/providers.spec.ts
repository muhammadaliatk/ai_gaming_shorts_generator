import { buildConfig } from '../../config/configuration';
import { StorageService } from '../../common/storage/storage.service';
import { ProviderError } from '../image-to-video-provider.interface';
import { findFileUrl, GradioSpaceProvider } from './gradio-space.provider';
import { HuggingFaceInferenceProvider } from './huggingface-inference.provider';
import { errorFromHttpStatus, InMemoryJobTracker, looksLikeVideo } from './job-tracker';

const storage = {} as StorageService;

describe('provider configuration', () => {
  it('HF provider is not configured without token / flag and says why', async () => {
    const cfg = buildConfig();
    cfg.ai.hfToken = '';
    cfg.ai.hfInference.enabled = true;
    const p = new HuggingFaceInferenceProvider(cfg, storage);
    expect(p.isConfigured()).toBe(false);
    const a = await p.checkAvailability();
    expect(a).toMatchObject({ available: false, configured: false, reason: 'HF_TOKEN is not set' });
  });

  it('HF provider refuses to generate when unconfigured', async () => {
    const cfg = buildConfig();
    cfg.ai.hfInference.enabled = false;
    const p = new HuggingFaceInferenceProvider(cfg, storage);
    await expect(
      p.generateVideo('x.png', 'p', { durationSec: 5, motion: 'zoom_in', sceneIndex: 0, outputPath: 'o', idempotencyKey: 'k' }),
    ).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });

  it('Gradio provider builds named params from the template', () => {
    const cfg = buildConfig();
    cfg.ai.gradio.paramsTemplate = '{"input_image":"{{image}}","prompt":"{{prompt}}","steps":4}';
    const p = new GradioSpaceProvider(cfg, storage);
    expect(p.parseTemplate('IMG', 'hello')).toEqual({ input_image: 'IMG', prompt: 'hello', steps: 4 });
  });

  it('Gradio provider rejects a template without an image placeholder', () => {
    const cfg = buildConfig();
    cfg.ai.gradio.paramsTemplate = '{"prompt":"{{prompt}}"}';
    expect(() => new GradioSpaceProvider(cfg, storage).parseTemplate('IMG', 'x')).toThrow(ProviderError);
  });
});

describe('helpers', () => {
  it('maps HTTP status codes to provider errors', () => {
    expect(errorFromHttpStatus('p', 402, 'x')).toMatchObject({ code: 'QUOTA_EXCEEDED', retryable: false });
    expect(errorFromHttpStatus('p', 429, 'x')).toMatchObject({ code: 'RATE_LIMITED', retryable: true });
    expect(errorFromHttpStatus('p', 401, 'x')).toMatchObject({ code: 'NOT_CONFIGURED', retryable: false });
    expect(errorFromHttpStatus('p', 503, 'x')).toMatchObject({ code: 'UNAVAILABLE', retryable: true });
    expect(errorFromHttpStatus('p', 500, 'x')).toMatchObject({ code: 'FAILED' });
  });

  it('finds the video URL in different Gradio result shapes', () => {
    expect(findFileUrl([{ video: { url: 'https://a/v.mp4' } }, 123])).toBe('https://a/v.mp4');
    expect(findFileUrl([{ url: 'https://b/x.mp4', path: '/tmp/x' }])).toBe('https://b/x.mp4');
    expect(findFileUrl([[{ value: { url: 'https://c/y.mp4' } }]])).toBe('https://c/y.mp4');
    expect(findFileUrl(['just text'])).toBeNull();
    expect(findFileUrl([{ url: 'file:///etc/passwd' }])).toBeNull();
  });

  it('recognises video containers', () => {
    const mp4 = Buffer.alloc(2048);
    mp4.write('ftyp', 4, 'ascii');
    expect(looksLikeVideo(mp4)).toBe(true);
    expect(looksLikeVideo(Buffer.from('<html>error</html>'.repeat(100)))).toBe(false);
  });

  it('job tracker reports success, failure and unknown jobs', async () => {
    const t = new InMemoryJobTracker('test');
    t.start('ok', async (update) => {
      update({ state: 'running', progress: 0.5 });
      return Buffer.from('data');
    });
    t.start('bad', async () => {
      throw new ProviderError('RATE_LIMITED', 'slow down', true, 'test');
    });
    await new Promise((r) => setImmediate(r));
    expect(t.status('ok').state).toBe('succeeded');
    expect(t.take('ok').toString()).toBe('data');
    expect(t.status('bad')).toMatchObject({ state: 'failed', error: { code: 'RATE_LIMITED' } });
    expect(() => t.status('missing')).toThrow(ProviderError);
  });
});
