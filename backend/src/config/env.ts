import * as path from 'path';
import * as dotenv from 'dotenv';

/**
 * Repository root. Works from both `src/config` (ts-node/jest) and
 * `dist/config` (compiled) because both are two levels below `backend/`.
 */
export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

let loaded = false;

/** Loads the shared repository-root `.env` once. Existing env vars win. */
export function loadRootEnv(): void {
  if (loaded) return;
  dotenv.config({ path: path.join(REPO_ROOT, '.env') });
  loaded = true;
}
