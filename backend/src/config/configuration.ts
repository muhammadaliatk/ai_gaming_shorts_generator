import * as path from 'path';
import { REPO_ROOT, loadRootEnv } from './env';

loadRootEnv();

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n)) throw new Error(`Environment variable ${name} must be an integer (got "${raw}")`);
  return n;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

function str(name: string, fallback = ''): string {
  const raw = process.env[name];
  return raw === undefined ? fallback : raw.trim();
}

export interface AppConfig {
  nodeEnv: string;
  port: number;
  corsOrigins: string[];
  redis: { host: string; port: number; password?: string; queuePrefix: string };
  generation: { concurrency: number; maxAttempts: number; workerEnabled: boolean };
  storage: { root: string; maxImageBytes: number; maxAudioBytes: number; cleanupTemp: boolean };
  engine: { url: string; token: string };
  ai: {
    providerOrder: string[];
    timeoutSec: number;
    hfToken: string;
    hfInference: { enabled: boolean; model: string; provider: string };
    gradio: { enabled: boolean; spaceId: string; apiName: string; paramsTemplate: string };
  };
}

export function buildConfig(): AppConfig {
  const storageRoot = str('STORAGE_ROOT', './storage');
  return {
    nodeEnv: str('NODE_ENV', 'development'),
    port: int('BACKEND_PORT', 3000),
    corsOrigins: str('CORS_ORIGINS', 'http://localhost:5173')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    redis: {
      host: str('REDIS_HOST', 'localhost'),
      port: int('REDIS_PORT', 6379),
      password: str('REDIS_PASSWORD') || undefined,
      queuePrefix: str('QUEUE_PREFIX', 'shorts'),
    },
    generation: {
      concurrency: Math.max(1, int('GENERATION_CONCURRENCY', 1)),
      maxAttempts: Math.max(1, int('GENERATION_MAX_ATTEMPTS', 2)),
      workerEnabled: bool('GENERATION_WORKER_ENABLED', true),
    },
    storage: {
      root: path.isAbsolute(storageRoot) ? storageRoot : path.resolve(REPO_ROOT, storageRoot),
      maxImageBytes: int('MAX_IMAGE_SIZE_MB', 15) * 1024 * 1024,
      maxAudioBytes: int('MAX_AUDIO_SIZE_MB', 25) * 1024 * 1024,
      cleanupTemp: bool('CLEANUP_TEMP_FILES', true),
    },
    engine: {
      url: str('VIDEO_ENGINE_URL', 'http://127.0.0.1:8000').replace(/\/+$/, ''),
      token: str('VIDEO_ENGINE_TOKEN'),
    },
    ai: {
      providerOrder: str('AI_PROVIDER_ORDER', 'huggingface-inference,gradio-space')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      timeoutSec: Math.max(30, int('AI_GENERATION_TIMEOUT_SEC', 600)),
      hfToken: str('HF_TOKEN'),
      hfInference: {
        enabled: bool('HF_I2V_ENABLED', false),
        model: str('HF_I2V_MODEL', 'Wan-AI/Wan2.2-I2V-A14B'),
        provider: str('HF_I2V_PROVIDER', 'auto'),
      },
      gradio: {
        enabled: bool('GRADIO_SPACE_ENABLED', false),
        spaceId: str('GRADIO_SPACE_ID'),
        apiName: str('GRADIO_API_NAME', '/generate_video'),
        paramsTemplate: str('GRADIO_PARAMS_TEMPLATE', '{"input_image":"{{image}}","prompt":"{{prompt}}"}'),
      },
    },
  };
}

export const APP_CONFIG = 'APP_CONFIG';
