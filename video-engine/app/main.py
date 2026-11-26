"""FastAPI entry point for the video engine.

Run:  .venv\\Scripts\\python -m app        (from the video-engine folder)
"""
from __future__ import annotations

import hmac
import logging
import threading
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from . import voice_processor
from .config import get_settings
from .errors import EngineError
from .ffmpeg_utils import ffmpeg_version, find_ffmpeg
from .handlers import parse_payload, probe_file
from .schemas import ProbeRequest, TaskRequest
from .tasks import TaskManager

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("engine")

tasks = TaskManager(get_settings().max_parallel_tasks)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    s = get_settings()
    s.storage_root.mkdir(parents=True, exist_ok=True)
    try:
        log.info("FFmpeg: %s (%s)", find_ffmpeg(), ffmpeg_version())
    except EngineError as exc:
        log.error(exc.message)
    if not s.token:
        log.warning("VIDEO_ENGINE_TOKEN is empty - set it in .env (backend and engine must share it)")
    if s.whisper_preload:
        # warm up Whisper in the background so the first job doesn't wait on it
        def preload() -> None:
            try:
                voice_processor.get_model()
            except EngineError as exc:
                log.warning("Whisper preload failed: %s", exc.message)

        threading.Thread(target=preload, name="whisper-preload", daemon=True).start()
    log.info("Storage root: %s", s.storage_root)
    yield
    tasks.shutdown()


app = FastAPI(title="AI Gaming Shorts - Video Engine", version="1.0.0", lifespan=lifespan)


def require_token(x_engine_token: str | None = Header(default=None)) -> None:
    expected = get_settings().token
    if not expected:
        return  # token not configured (local dev); startup logs a warning
    if not x_engine_token or not hmac.compare_digest(x_engine_token, expected):
        raise EngineError("UNAUTHORIZED", "Invalid or missing engine token", status=401)


@app.exception_handler(EngineError)
async def engine_error_handler(_req: Request, exc: EngineError) -> JSONResponse:
    return JSONResponse(status_code=exc.status, content={"error": exc.to_dict()})


@app.exception_handler(RequestValidationError)
async def validation_handler(_req: Request, exc: RequestValidationError) -> JSONResponse:
    err = EngineError("INVALID_REQUEST", "Request validation failed",
                      details={"errors": exc.errors()}, status=422)
    return JSONResponse(status_code=422, content={"error": err.to_dict()})


@app.get("/health", dependencies=[Depends(require_token)])
def health() -> dict:
    try:
        path = find_ffmpeg()
        ff = {"available": True, "path": path, "version": ffmpeg_version()}
    except EngineError:
        ff = {"available": False, "path": None, "version": None}
    return {
        "status": "ok" if ff["available"] else "degraded",
        "ffmpeg": ff,
        "whisper": {"model": get_settings().whisper_model, "loaded": voice_processor.model_loaded()},
        "activeTasks": tasks.active_count(),
    }


@app.post("/v1/probe", dependencies=[Depends(require_token)])
def probe_endpoint(req: ProbeRequest) -> dict:
    return probe_file(req.path)


@app.post("/v1/tasks/{task_type}", dependencies=[Depends(require_token)])
def submit_task(task_type: str, req: TaskRequest) -> dict:
    payload, fn = parse_payload(task_type, req.payload)  # validate before queuing
    task = tasks.submit(task_type, f"{task_type}:{req.key}", lambda report: fn(payload, report))
    return task.to_api()


@app.get("/v1/tasks/{task_id}", dependencies=[Depends(require_token)])
def get_task(task_id: str) -> dict:
    task = tasks.get(task_id)
    if not task:
        raise EngineError("TASK_NOT_FOUND", "Task not found (the engine may have restarted)", retryable=True, status=404)
    return task.to_api()
