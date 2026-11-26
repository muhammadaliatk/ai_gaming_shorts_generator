# AI Gaming Shorts Generator

Turn **5 gaming screenshots + your own voice** into a **60-second vertical
(1080×1920, 30 fps, H.264/AAC) MP4**, ready for YouTube Shorts. It includes
subtitles synced to your voice, transitions, camera motion and optional
royalty-free background music.

Everything runs locally on a CPU-only Windows laptop for **$0**. AI image-to-video
providers are optional, replaceable adapters. Without them the app uses its
local cinematic renderer and **always says so**: it never labels FFmpeg camera
motion as "AI".

```
frontend/      React + Vite + TypeScript + Tailwind dashboard        :5173
backend/       NestJS REST API + BullMQ worker + Prisma/PostgreSQL   :3000  (/api/docs = Swagger)
video-engine/  Python FastAPI: FFmpeg, OpenCV, Pillow, Whisper        :8000  (localhost only)
storage/       uploads/ audio/ temp/ output/ music/   (per-project folders)
samples/       original procedural test images + TTS narration (no game assets)
docker-compose.yml   PostgreSQL 16 + Redis 7
```

---

## 1. Prerequisites (Windows 11)

| Tool | Version used | Install |
| --- | --- | --- |
| Node.js | 20.19+ | https://nodejs.org |
| Python | 3.12 | `winget install Python.Python.3.12` |
| Docker Desktop | any recent | https://www.docker.com/products/docker-desktop |
| FFmpeg | 6+ (tested 9.0) | `winget install Gyan.FFmpeg`, then **open a new terminal** |

No GPU, no paid API key and no local AI video model are required.

## 2. First-time setup

Run these in PowerShell from the repository root:

```powershell
copy .env.example .env               # then edit VIDEO_ENGINE_TOKEN to any random string
docker compose up -d                 # PostgreSQL + Redis

cd backend
npm install
npm run prisma:deploy                # apply migrations (dev DB)
npm run prisma:seed                  # local user
cd ..

cd frontend
npm install
cd ..

cd video-engine
py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
cd ..
```

## 3. Run it (3 terminals)

```powershell
# Terminal 1 - video engine (first start downloads the Whisper model once, about 140 MB)
cd video-engine; .\.venv\Scripts\python -m app

# Terminal 2 - API + background worker
cd backend; npm run start:dev

# Terminal 3 - web app
cd frontend; npm run dev
```

Open **http://localhost:5173**. API docs are at **http://localhost:3000/api/docs**.
Health is at http://localhost:3000/api/health.

## 4. Using it

1. **Create video** → name, game category (GTA, PUBG, Minecraft, Fortnite, CoD, racing…).
2. Drop **5 images** into the scene slots. You can replace or remove each one.
3. **Record** your voice in the browser (it auto-stops at 60 s) or **upload** an audio file.
4. Pick **Cinematic**, **AI**, or **AI + fallback**, then toggle music and subtitles.
5. **Generate video**. The progress page shows real backend stages:
   uploading → analyzing voice → processing images → generating animations →
   creating subtitles → rendering → completed.
6. Preview, then **Download MP4** (and optionally the `.srt`). You can regenerate or edit later.

On a 4-core laptop a 60 s short takes roughly **3–6 minutes**. The output is written to
`storage/output/{projectId}/gaming-short.mp4`. Regenerating replaces it, so there are no duplicates.

---

## 5. How the video is made

| Stage | What really happens |
| --- | --- |
| Analyzing voice | FFmpeg converts the recording to 48 kHz WAV and measures it exactly. **faster-whisper** (Whisper, int8, CPU) transcribes English with word timestamps. |
| Processing images | Pillow fully decodes each image, applies EXIF rotation, caps the size and validates it. The 5 scene cuts are placed near 12/24/36/48 s and **snapped to pauses in your speech**. |
| Generating animations | **Cinematic:** OpenCV computes a sub-pixel Ken Burns zoom or pan per frame over a blurred background, with the aspect ratio preserved (no stretching), and pipes the frames to x264. **AI:** each image goes to the configured provider and the returned clip is fitted to 9:16. |
| Creating subtitles | Words are grouped into short cues and rendered as bold white captions with a dark outline and box. They sit in the lower safe area, left of Shorts' side buttons and above the title area. An SRT is also produced. |
| Rendering | FFmpeg joins the scenes with `xfade` transitions, adds a light grade and vignette, and burns in the captions. It mixes the **unaltered-length voice** (cleaned up and loudness-normalized) with quieter music that is ducked under speech and faded in and out. Output is H.264 High / AAC 192k at 1080×1920, 30 fps, with faststart. |

**The voice is never cut.** If a recording is longer than 60 s, generation is
refused with a clear message (the UI also warns before upload) instead of trimming
speech. Shorter recordings are fine; the job reports how many seconds have no voice.

**Music:** no copyrighted music is bundled. Either drop royalty-free files you have rights
to into `storage/music/`, or the engine **synthesizes an original track** (numpy) matched
to the game category.

---

## 6. AI providers: what is free and what is not

AI animation goes through an adapter interface (`backend/src/ai-providers`):

```ts
interface ImageToVideoProvider {
  checkAvailability(); generateVideo(imagePath, prompt, options);
  getGenerationStatus(jobId); downloadGeneratedVideo(jobId, dest);
}
```

| Provider id | Type | Status | Cost / limits |
| --- | --- | --- | --- |
| `cinematic` | Local FFmpeg/OpenCV camera motion (**not AI**) | Always on | Free |
| `huggingface-inference` | **Official** Hugging Face Inference Providers API, task `image-to-video` (`@huggingface/inference`), default model `Wan-AI/Wan2.2-I2V-A14B` | Off until configured | Needs a free HF token. Free accounts get **less than $0.10/month** of credits, which is enough for very few clips. After that HF returns HTTP 402 and scenes fall back (in Both mode). Paid PRO or pay-as-you-go credits remove that limit. |
| `gradio-space` | A Hugging Face **Gradio Space** called through the official `@gradio/client` | Off until configured | **Public demo, not a reliable API.** ZeroGPU daily quotas, queues, sleeping Spaces and parameter changes are all possible. Configure the Space id, endpoint and parameter template yourself from its "Use via API" page. |

Enable the official HF provider in `.env`:

```ini
HF_TOKEN=hf_xxx                    # https://huggingface.co/settings/tokens (read access is enough)
HF_I2V_ENABLED=true
HF_I2V_MODEL=Wan-AI/Wan2.2-I2V-A14B  # any model with an image-to-video Inference Provider
HF_I2V_PROVIDER=auto
```

**Modes**
- **Cinematic** never calls AI.
- **AI** uses AI providers only. If none is available, the request is refused up front. If generation fails, the job fails. It never silently substitutes cinematic.
- **Both** tries AI per scene and falls back to cinematic, recording the reason. A circuit breaker stops calling a provider after a quota or rate-limit error.

The progress and preview pages show, **per scene**, whether it was AI (and which provider)
or cinematic.

**Wan 2.2 locally?** Wan 2.2 is open-weight, but even the 5B TI2V model needs a
CUDA GPU with roughly 24 GB of VRAM to run at a usable speed. It cannot run on an Intel iGPU and
16 GB RAM laptop, so this project does not download it. To self-host it, run it on a GPU machine
(for example a rented cloud GPU or a duplicated Space on paid hardware) behind an HTTP endpoint,
then add a provider class implementing `ImageToVideoProvider` and register it in
`ai-providers.module.ts` and `AI_PROVIDER_ORDER`.

---

## 7. API

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/projects` | Create project |
| GET | `/api/projects` | List (paginated, filter by status) |
| GET | `/api/projects/stats` | Dashboard counts and recent projects |
| GET / PATCH / DELETE | `/api/projects/:id` | Details / update settings / delete with all files |
| POST | `/api/projects/:id/images` | Upload up to 5 images (`images[]`, optional `slots`) |
| DELETE | `/api/projects/:id/images/:slot` | Remove an image |
| POST / DELETE | `/api/projects/:id/audio` | Upload or replace / remove the voice |
| GET | `/api/projects/:id/assets/:assetId/file` | Stream an uploaded file (owner only) |
| POST | `/api/projects/:id/generate` | Start or regenerate (idempotent: returns the active job) |
| GET | `/api/jobs/:id` | Job status, stage, real progress, scene report, errors |
| GET | `/api/projects/:id/jobs` | Job history |
| GET | `/api/projects/:id/video` | Video metadata and URLs |
| GET | `/api/projects/:id/video/file[?download=1]` | Stream (HTTP Range) / download the MP4 |
| GET | `/api/projects/:id/video/subtitles.srt` | Subtitles |
| GET | `/api/ai-providers` | Provider availability (never exposes tokens) |
| GET | `/api/health` | DB, Redis, engine, providers |

Errors always have this shape: `{ statusCode, code, message, details?, path, timestamp }`.

## 8. Reliability and security

- Uploads are checked against **magic bytes**, not the client MIME type. Limits: images JPEG/PNG/WebP, 320 px to 8192 px, at most 40 MP, at most 15 MB; audio at most 25 MB. Truncated files are rejected.
- **Server-generated file names only.** Original names are sanitized for display. Every path is resolved and checked to stay inside `STORAGE_ROOT`, in both the backend and the engine.
- **Ownership scoping:** every query is filtered by user id. The MVP runs in single-user "local" mode with a seeded user; replace `LocalAuthGuard` with a JWT guard to add accounts.
- The engine binds to `127.0.0.1` and requires the shared `VIDEO_ENGINE_TOKEN`. All FFmpeg calls use **argument lists**, never shell strings.
- **Idempotent jobs:** a partial unique index allows only one active job per project, the BullMQ job id equals the DB job id, and engine tasks are keyed per attempt.
- **Retries:** transient failures (engine restart, timeouts, rate limits) retry with exponential backoff. Permanent ones (voice too long, missing files, AI not configured) fail immediately with a clear code.
- When Redis is down, generate returns `503 QUEUE_UNAVAILABLE` and the worker reconnects automatically. On startup, jobs lost from Redis are marked failed.
- Per-job temp folders are deleted after each job. Stale temp folders (more than 24 h old) are removed at startup. Partial files are written as `.part` and atomically renamed.

## 9. Tests

```powershell
docker compose up -d
cd backend;  npm test                  # unit + API e2e (uses the gaming_shorts_test DB, worker disabled)
cd frontend; npm test; npm run build
cd video-engine; .\.venv\Scripts\python -m pytest   # image processing, scenes, subtitles, real FFmpeg renders, Whisper

# Full end-to-end with the real running stack (engine + backend running):
cd backend; npm run test:full          # cinematic mode
node scripts/full-e2e.js BOTH          # AI + fallback mode
```

Sample assets come from `scripts/generate_sample_images.py` (procedurally drawn scenes)
and `scripts/generate-sample-voice.ps1` (Windows built-in speech synthesis).

### Verified on the development machine (Windows 11, 16 GB, Intel iGPU, CPU only)

| Suite | Result |
| --- | --- |
| Backend unit + API e2e (Jest) | 62 passed |
| Video engine (pytest: images, scenes, subtitles, real FFmpeg renders, Whisper tiny.en) | 48 passed |
| Frontend (Vitest + `tsc` + production build) | 3 passed, build OK |
| Full stack, `CINEMATIC` | ✓ 1080×1920, 30 fps, 60.0 s, H.264/AAC, subtitles, music. Rendered in 174 s, including the first Whisper `base.en` load |
| Full stack, `BOTH` (no AI provider configured) | ✓ all 5 scenes reported as *cinematic fallback* with the reason. Rendered in 145 s |
| Voice longer than 60 s | ✓ measured at upload, warned, generation refused (422). Speech is never trimmed |

Audio check: the music-only tail (after the narration ends) measures about 14 dB quieter than the overall mix, so the voice clearly dominates.

### Known limitations (v1)

- **AI providers are implemented but untested against the live services.** No `HF_TOKEN` was configured,
  so the HF and Gradio adapters are covered by unit tests with fakes. The first real AI run may need
  `HF_I2V_MODEL` / `HF_I2V_PROVIDER` adjusted to whatever Inference Providers currently serve.
- Single-user local auth (the data model and ownership checks are ready for real accounts).
- English transcription only. The output is a fixed 60 s.
- Engine tasks are held in memory: if the engine restarts mid-job, the backend retries the job (up to `GENERATION_MAX_ATTEMPTS`).
- Browser microphone recording uses the standard MediaRecorder API (WebM/Opus or MP4/AAC). Test it in your
  browser; headless testing can't grant microphone access.
- If the Whisper model download stalls, your network may be blocking a Hugging Face CDN host.
  The engine already disables the Xet transfer protocol (`HF_HUB_DISABLE_XET=1`); retry, or check DNS for `*.cdn.hf.co`.

## 10. Configuration

See [.env.example](.env.example). The main settings are `WHISPER_MODEL` (`tiny.en` / `base.en` / `small.en`),
`FINAL_RENDER_PRESET`, `GENERATION_CONCURRENCY` (keep 1 on a laptop) and `GENERATION_MAX_ATTEMPTS`.

## 11. Troubleshooting

- **"Video engine is not reachable"**: start terminal 1, and check that `VIDEO_ENGINE_TOKEN` matches in `.env`.
- **FFmpeg not found**: open a *new* terminal after `winget install Gyan.FFmpeg`, or set `FFMPEG_PATH`.
- **First job is slow at "Analyzing voice"**: the Whisper model is downloading (once).
- **Microphone blocked**: allow mic access for `localhost`, or upload an audio file instead.
- **Port in use**: change `BACKEND_PORT` / `VIDEO_ENGINE_PORT` (and `VIDEO_ENGINE_URL`) in `.env`.
