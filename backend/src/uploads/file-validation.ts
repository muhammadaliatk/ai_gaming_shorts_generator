import { HttpStatus } from '@nestjs/common';
import { createHash } from 'crypto';
import { fromBuffer } from 'file-type';
import { imageSize } from 'image-size';
import { AppException } from '../common/errors/app.exception';

/** Detected (magic-byte) types we accept. The client-declared MIME type is never trusted. */
export const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export const AUDIO_TYPES: Record<string, string> = {
  webm: 'audio/webm', // MediaRecorder (Chrome/Edge/Firefox)
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4', // MediaRecorder (Safari), phone recorders
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
};

export const IMAGE_LIMITS = { minSide: 320, maxSide: 8192, maxPixels: 40_000_000 };

export interface ValidatedFile {
  ext: string;
  mimeType: string;
  sha256: string;
  sizeBytes: number;
  width?: number;
  height?: number;
}

export function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Display-only version of a user-supplied file name: strips any directory
 * components, control characters and unusual symbols, and truncates.
 * The stored file name on disk is always server-generated.
 */
export function sanitizeOriginalName(name: string | undefined, fallback: string): string {
  if (!name) return fallback;
  // multer delivers latin1-decoded names; re-decode as UTF-8
  let decoded = name;
  try {
    decoded = Buffer.from(name, 'latin1').toString('utf8');
  } catch {
    /* keep original */
  }
  const base = decoded.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^\p{L}\p{N}._ ()-]/gu, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

function ensureNotEmpty(buf: Buffer | undefined): asserts buf is Buffer {
  if (!buf || buf.length === 0) {
    throw new AppException('EMPTY_FILE', 'Uploaded file is empty', HttpStatus.BAD_REQUEST);
  }
}

export async function validateImage(buf: Buffer | undefined, maxBytes: number): Promise<ValidatedFile> {
  ensureNotEmpty(buf);
  if (buf.length > maxBytes) {
    throw new AppException(
      'FILE_TOO_LARGE',
      `Image exceeds ${Math.round(maxBytes / 1024 / 1024)} MB`,
      HttpStatus.PAYLOAD_TOO_LARGE,
    );
  }
  const type = await fromBuffer(buf);
  if (!type || !(type.ext in IMAGE_TYPES)) {
    throw new AppException(
      'UNSUPPORTED_IMAGE_TYPE',
      'Only JPEG, PNG and WebP images are supported',
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      { detected: type?.mime ?? 'unknown' },
    );
  }
  if (!hasCompleteImageTrailer(buf, type.ext)) {
    throw new AppException('CORRUPT_IMAGE', 'Image file is truncated or incomplete', HttpStatus.BAD_REQUEST);
  }
  let width: number | undefined;
  let height: number | undefined;
  try {
    const dim = imageSize(buf);
    width = dim.width;
    height = dim.height;
    // EXIF orientations 5-8 swap width/height
    if (dim.orientation && dim.orientation >= 5 && width && height) [width, height] = [height, width];
  } catch {
    throw new AppException('CORRUPT_IMAGE', 'Image could not be read (corrupt file?)', HttpStatus.BAD_REQUEST);
  }
  if (!width || !height) {
    throw new AppException('CORRUPT_IMAGE', 'Image dimensions could not be determined', HttpStatus.BAD_REQUEST);
  }
  if (Math.min(width, height) < IMAGE_LIMITS.minSide) {
    throw new AppException(
      'IMAGE_TOO_SMALL',
      `Image is ${width}x${height}; the shorter side must be at least ${IMAGE_LIMITS.minSide}px`,
      HttpStatus.BAD_REQUEST,
    );
  }
  if (Math.max(width, height) > IMAGE_LIMITS.maxSide || width * height > IMAGE_LIMITS.maxPixels) {
    throw new AppException(
      'IMAGE_TOO_LARGE',
      `Image is ${width}x${height}; maximum is ${IMAGE_LIMITS.maxSide}px per side / 40 megapixels`,
      HttpStatus.BAD_REQUEST,
    );
  }
  return { ext: type.ext, mimeType: IMAGE_TYPES[type.ext], sha256: sha256(buf), sizeBytes: buf.length, width, height };
}

/**
 * Cheap completeness check (full decoding happens in the Python engine):
 * PNG must contain the IEND chunk, JPEG an EOI marker near the end, and a
 * WebP RIFF container must be as long as its header claims.
 */
export function hasCompleteImageTrailer(buf: Buffer, ext: string): boolean {
  if (ext === 'png') return buf.subarray(Math.max(0, buf.length - 64)).includes('IEND');
  if (ext === 'jpg') {
    const tail = buf.subarray(Math.max(0, buf.length - 4096));
    return tail.includes(Buffer.from([0xff, 0xd9]));
  }
  if (ext === 'webp') return buf.length >= 12 && buf.readUInt32LE(4) + 8 <= buf.length;
  return true;
}

export async function validateAudio(buf: Buffer | undefined, maxBytes: number): Promise<ValidatedFile> {
  ensureNotEmpty(buf);
  if (buf.length > maxBytes) {
    throw new AppException(
      'FILE_TOO_LARGE',
      `Audio exceeds ${Math.round(maxBytes / 1024 / 1024)} MB`,
      HttpStatus.PAYLOAD_TOO_LARGE,
    );
  }
  const type = await fromBuffer(buf);
  if (!type || !(type.ext in AUDIO_TYPES)) {
    throw new AppException(
      'UNSUPPORTED_AUDIO_TYPE',
      'Supported audio formats: WebM, OGG/Opus, MP3, WAV, M4A/MP4, AAC, FLAC',
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      { detected: type?.mime ?? 'unknown' },
    );
  }
  return { ext: type.ext, mimeType: AUDIO_TYPES[type.ext], sha256: sha256(buf), sizeBytes: buf.length };
}
