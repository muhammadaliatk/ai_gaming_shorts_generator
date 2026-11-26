#!/usr/bin/env node
/**
 * Runs the Prisma CLI with the repository-root .env loaded.
 * Usage: node scripts/prisma.js migrate dev
 *        node scripts/prisma.js --test migrate deploy   (uses DATABASE_URL_TEST)
 */
const path = require('path');
const { spawnSync } = require('child_process');
require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env') });

const args = process.argv.slice(2);
const env = { ...process.env };
const testIdx = args.indexOf('--test');
if (testIdx !== -1) {
  args.splice(testIdx, 1);
  if (!env.DATABASE_URL_TEST) {
    console.error('DATABASE_URL_TEST is not set in .env');
    process.exit(1);
  }
  env.DATABASE_URL = env.DATABASE_URL_TEST;
}

const prismaBin = require.resolve('prisma/build/index.js');
const result = spawnSync(process.execPath, [prismaBin, ...args], {
  stdio: 'inherit',
  env,
  cwd: path.resolve(__dirname, '..'),
});
process.exit(result.status ?? 1);
