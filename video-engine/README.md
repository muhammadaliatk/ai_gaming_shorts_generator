# Video engine (Python)

CPU-only media service used by the backend worker. It runs FastAPI on
`127.0.0.1:8000`, only accepts requests carrying the shared `VIDEO_ENGINE_TOKEN`
and only reads or writes files inside `STORAGE_ROOT`.

| Module | Responsibility |
| --- | --- |
| `app/main.py` | FastAPI app, token check, task endpoints |
| `app/tasks.py` | Background task pool (idempotent by key, real progress) |
| `app/image_processor.py` | Pillow decode and validation, EXIF orientation, layout, blurred background |
| `app/scene_planner.py` | 5 scene cuts snapped to pauses in speech, frame-aligned |
| `app/video_renderer.py` | Ken Burns zoom/pan (OpenCV → FFmpeg pipe) and final composition |
| `app/ai_animation.py` | Fits clips returned by AI providers to 1080x1920 (ping-pong loop and blurred fill) |
| `app/voice_processor.py` | Audio normalization and Whisper transcription (faster-whisper, int8 CPU) |
| `app/subtitle_generator.py` | Word-timed caption cues, SRT, caption PNG track |
| `app/audio_processor.py` | Generated royalty-free music, voice processing, music ducking and fades |
| `app/ffmpeg_utils.py` | FFmpeg discovery, safe subprocess calls, progress parsing, probing |

## API (all endpoints require the `x-engine-token` header)

- `GET /health` reports FFmpeg and Whisper status.
- `POST /v1/probe` with `{path}` returns duration, streams and size.
- `POST /v1/tasks/{type}` with `{key, payload}` starts a task. The same `key` returns the existing task.
- `GET /v1/tasks/{id}` returns `{status, progress, message, result, error}`.

Task types: `voice-analyze`, `prepare-images`, `cinematic-clip`, `fit-clip`,
`build-subtitles`, `compose`.

## Setup (Windows 11)

```powershell
cd video-engine
py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python -m app          # starts on http://127.0.0.1:8000
```

You need FFmpeg on your `PATH` (`winget install Gyan.FFmpeg`, then open a new
terminal). You can also set `FFMPEG_PATH`. If neither is available, the bundled
`imageio-ffmpeg` binary is used.

On first start the Whisper model (`WHISPER_MODEL`, default `base.en`, about 140 MB)
downloads once into `video-engine/models/`. `tiny.en` is faster; `small.en`
is more accurate but slower.

## Tests

```powershell
.\.venv\Scripts\python -m pytest            # everything (real FFmpeg encodes + Whisper tiny.en)
.\.venv\Scripts\python -m pytest -m "not slow"   # skip the Whisper download/transcription test
```

## Performance notes (CPU only)

A 60-second short takes roughly 3–6 minutes on a 4-core laptop:
- Rendering the 5 cinematic scene clips is the main cost.
- The final encode (preset `FINAL_RENDER_PRESET=fast`) is the second biggest step.
- Use `veryfast` for quicker renders at a slightly larger file size.

No GPU or local AI video model is used.
