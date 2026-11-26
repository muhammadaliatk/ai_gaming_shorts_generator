#!/usr/bin/env node
/**
 * Full end-to-end test against the RUNNING stack (backend + worker + video engine
 * + Postgres + Redis). Uses the committed sample images and narration:
 *
 *   samples/images/scene-1.jpg ... scene-5.jpg   (procedurally generated, no game assets)
 *   samples/voice/narration.wav                  (Windows text-to-speech)
 *
 * Usage:  npm run test:full                 (CINEMATIC mode)
 *         node scripts/full-e2e.js BOTH     (AI with cinematic fallback)
 *         API_URL=http://127.0.0.1:3000 node scripts/full-e2e.js
 */
const fs = require('fs');
const path = require('path');

const API = (process.env.API_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const MODE = (process.argv[2] || 'CINEMATIC').toUpperCase();
const SAMPLES = path.resolve(__dirname, '..', '..', 'samples');
const TIMEOUT_MS = 30 * 60 * 1000;

function fail(msg) {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
}

async function call(method, url, body, isForm = false) {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: body && !isForm ? { 'content-type': 'application/json' } : undefined,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (!res.ok) fail(`${method} ${url} -> ${res.status}: ${text.slice(0, 500)}`);
  return json;
}

function fileBlob(p, type) {
  return new Blob([fs.readFileSync(p)], { type });
}

(async () => {
  const health = await fetch(`${API}/api/health`).then((r) => r.json()).catch(() => fail(`Backend not reachable at ${API}`));
  console.log(`health: ${health.status}`, JSON.stringify(health.services.videoEngine));
  if (!health.services.videoEngine.up) fail('Video engine is down - start it first (see README)');

  const project = await call('POST', '/api/projects', {
    name: `E2E sample short ${new Date().toISOString().slice(0, 16)}`,
    category: 'OTHER',
    animationMode: MODE,
    backgroundMusic: true,
    subtitlesEnabled: true,
  });
  console.log(`project ${project.id} (${MODE})`);

  const imgForm = new FormData();
  for (let i = 1; i <= 5; i++) {
    const p = path.join(SAMPLES, 'images', `scene-${i}.jpg`);
    if (!fs.existsSync(p)) fail(`Missing ${p} - run scripts/generate_sample_images.py`);
    imgForm.append('images', fileBlob(p, 'image/jpeg'), `scene-${i}.jpg`);
  }
  imgForm.append('slots', '0,1,2,3,4');
  const imgs = await call('POST', `/api/projects/${project.id}/images`, imgForm, true);
  console.log(`uploaded ${imgs.length} images`);

  const voicePath = path.join(SAMPLES, 'voice', 'narration.wav');
  if (!fs.existsSync(voicePath)) fail(`Missing ${voicePath} - run scripts/generate-sample-voice.ps1`);
  const audioForm = new FormData();
  audioForm.append('audio', fileBlob(voicePath, 'audio/wav'), 'narration.wav');
  const audio = await call('POST', `/api/projects/${project.id}/audio`, audioForm, true);
  console.log(`uploaded voice (${audio.durationSec ?? '?'}s)`, audio.warnings?.length ? audio.warnings : '');

  const { job } = await call('POST', `/api/projects/${project.id}/generate`, {});
  console.log(`job ${job.id} queued`);

  const started = Date.now();
  let last = '';
  let current = job;
  while (current.status === 'QUEUED' || current.status === 'RUNNING') {
    if (Date.now() - started > TIMEOUT_MS) fail('Timed out waiting for the job');
    await new Promise((r) => setTimeout(r, 2000));
    current = await call('GET', `/api/jobs/${job.id}`);
    const line = `${String(current.progress).padStart(3)}% ${current.stage.padEnd(22)} ${current.stageMessage ?? ''}`;
    if (line !== last) {
      console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${line}`);
      last = line;
    }
  }
  if (current.status !== 'COMPLETED') fail(`Job ${current.status}: ${JSON.stringify(current.error)}`);

  const video = await call('GET', `/api/projects/${project.id}/video`);
  const checks = [
    ['resolution 1080x1920', video.width === 1080 && video.height === 1920],
    ['~30 fps', Math.abs(video.fps - 30) < 0.5],
    ['~60 seconds', Math.abs(video.durationSec - 60) < 1],
    ['H.264 video', video.videoCodec === 'h264'],
    ['AAC audio', video.audioCodec === 'aac'],
    ['subtitles burned in', video.hasSubtitles === true],
    ['background music', video.hasMusic === true],
    ['5 scenes reported', Array.isArray(current.sceneReport) && current.sceneReport.length === 5],
  ];
  const res = await fetch(`${API}${video.downloadUrl}`);
  const buf = Buffer.from(await res.arrayBuffer());
  checks.push(['download is an MP4', res.ok && buf.subarray(4, 8).toString() === 'ftyp']);
  checks.push(['download has attachment header', /attachment/.test(res.headers.get('content-disposition') || '')]);
  const range = await fetch(`${API}${video.streamUrl}`, { headers: { range: 'bytes=0-1023' } });
  checks.push(['HTTP range (seeking) supported', range.status === 206]);

  console.log('\nScene report:');
  for (const s of current.sceneReport) {
    console.log(`  scene ${s.scene}: ${s.kind.padEnd(9)} ${s.provider}${s.fallbackReason ? ` (fallback: ${s.fallbackReason})` : ''}`);
  }
  console.log(`\nTranscript: ${(video.transcript || []).map((s) => s.text).join(' ').slice(0, 300)}...`);
  console.log('\nChecks:');
  let ok = true;
  for (const [name, pass] of checks) {
    console.log(`  ${pass ? '✓' : '✗'} ${name}`);
    ok = ok && pass;
  }
  const out = path.resolve(__dirname, '..', '..', 'storage', 'output', project.id, 'gaming-short.mp4');
  console.log(`\nVideo: ${out}`);
  console.log(`Size: ${(buf.length / 1024 / 1024).toFixed(1)} MB, rendered in ${((Date.now() - started) / 1000).toFixed(0)}s`);
  console.log(`Open in the UI: http://localhost:5173/projects/${project.id}`);
  if (!ok) fail('Some checks failed');
  console.log('\n✓ End-to-end test passed');
})().catch((e) => fail(e.stack || String(e)));
