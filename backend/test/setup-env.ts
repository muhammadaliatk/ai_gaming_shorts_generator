/**
 * Test environment: isolated database, queue prefix and storage directory.
 * The generation worker is disabled so API tests only exercise job creation;
 * the full pipeline is covered by scripts/full-e2e.js against running services.
 */
import * as os from 'os';
import * as path from 'path';
import { loadRootEnv } from '../src/config/env';

loadRootEnv();

if (!process.env.DATABASE_URL_TEST) {
  throw new Error('DATABASE_URL_TEST must be set (see .env.example)');
}
process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
process.env.GENERATION_WORKER_ENABLED = 'false';
process.env.QUEUE_PREFIX = 'shorts-test';
process.env.STORAGE_ROOT = path.join(os.tmpdir(), `shorts-test-storage-${process.pid}`);
// Point at a closed port: tests must not depend on a running video engine.
process.env.VIDEO_ENGINE_URL = 'http://127.0.0.1:9';
process.env.HF_I2V_ENABLED = 'false';
process.env.GRADIO_SPACE_ENABLED = 'false';
process.env.MAX_IMAGE_SIZE_MB = '2';
process.env.MAX_AUDIO_SIZE_MB = '2';
