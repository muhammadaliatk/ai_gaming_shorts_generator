import { AppException } from '../common/errors/app.exception';
import { makePng, makeWav } from '../../test/fixtures';
import { sanitizeOriginalName, validateAudio, validateImage } from './file-validation';

const MB = 1024 * 1024;

async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  await expect(p).rejects.toBeInstanceOf(AppException);
  await p.catch((e: AppException) => expect(e.code).toBe(code));
}

describe('validateImage', () => {
  it('accepts a real PNG and reports dimensions', async () => {
    const v = await validateImage(makePng(640, 360), 5 * MB);
    expect(v).toMatchObject({ ext: 'png', mimeType: 'image/png', width: 640, height: 360 });
    expect(v.sha256).toHaveLength(64);
  });

  it('rejects non-image bytes even with an image-like name', async () => {
    await expectCode(validateImage(Buffer.from('<?php echo "hi"; ?>'.repeat(20)), 5 * MB), 'UNSUPPORTED_IMAGE_TYPE');
  });

  it('rejects audio disguised as an image', async () => {
    await expectCode(validateImage(makeWav(0.2), 5 * MB), 'UNSUPPORTED_IMAGE_TYPE');
  });

  it('rejects images that are too small', async () => {
    await expectCode(validateImage(makePng(200, 200), 5 * MB), 'IMAGE_TOO_SMALL');
  });

  it('rejects files over the size limit', async () => {
    await expectCode(validateImage(makePng(640, 360), 100), 'FILE_TOO_LARGE');
  });

  it('rejects empty uploads', async () => {
    await expectCode(validateImage(Buffer.alloc(0), 5 * MB), 'EMPTY_FILE');
  });

  it('rejects a truncated PNG', async () => {
    const png = makePng(640, 360);
    await expect(validateImage(png.subarray(0, 30), 5 * MB)).rejects.toBeInstanceOf(AppException);
  });
});

describe('validateAudio', () => {
  it('accepts WAV', async () => {
    const v = await validateAudio(makeWav(0.5), 5 * MB);
    expect(v).toMatchObject({ ext: 'wav', mimeType: 'audio/wav' });
  });

  it('accepts WebM (MediaRecorder) by magic bytes', async () => {
    // Minimal EBML header with DocType "webm"
    const webm = Buffer.from(
      '1a45dfa39f4286810142f7810142f2810442f381084282847765626d4287810442858102',
      'hex',
    );
    const v = await validateAudio(Buffer.concat([webm, Buffer.alloc(2048)]), 5 * MB);
    expect(v.ext).toBe('webm');
  });

  it('rejects images as audio', async () => {
    await expectCode(validateAudio(makePng(400, 400), 5 * MB), 'UNSUPPORTED_AUDIO_TYPE');
  });

  it('rejects oversize audio', async () => {
    await expectCode(validateAudio(makeWav(1), 1000), 'FILE_TOO_LARGE');
  });
});

describe('sanitizeOriginalName', () => {
  it('strips directory traversal components', () => {
    expect(sanitizeOriginalName('../../etc/passwd', 'x')).toBe('passwd');
    expect(sanitizeOriginalName('..\\..\\windows\\system32\\evil.png', 'x')).toBe('evil.png');
  });

  it('removes control and shell characters', () => {
    expect(sanitizeOriginalName('a\u0000b;rm -rf $(x)|`y`.png', 'x')).toBe('ab_rm -rf _(x)__y_.png');
  });

  it('removes leading dots and falls back when empty', () => {
    expect(sanitizeOriginalName('.htaccess', 'x')).toBe('htaccess');
    expect(sanitizeOriginalName('...', 'fallback')).toBe('fallback');
    expect(sanitizeOriginalName(undefined, 'fallback')).toBe('fallback');
  });

  it('truncates long names', () => {
    expect(sanitizeOriginalName('a'.repeat(500) + '.png', 'x').length).toBeLessThanOrEqual(120);
  });
});
