"""In-memory background task manager.

Heavy work (transcription, rendering) runs in a small thread pool sized for
a CPU-only laptop. Tasks are idempotent per `key`: re-submitting the same key
returns the existing task unless it failed. Tasks are lost if the engine
restarts; the backend sees TASK_NOT_FOUND (retryable) and retries the job.
"""
from __future__ import annotations

import logging
import threading
import time
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Callable

from .errors import EngineError

log = logging.getLogger("engine.tasks")

Reporter = Callable[[float, "str | None"], None]
TaskFn = Callable[[Reporter], dict[str, Any]]

RETENTION_SECONDS = 3600


@dataclass
class Task:
    id: str
    type: str
    key: str
    status: str = "queued"  # queued | running | succeeded | failed
    progress: float = 0.0
    message: str | None = "Queued"
    result: dict[str, Any] | None = None
    error: dict[str, Any] | None = None
    created_at: float = field(default_factory=time.time)
    finished_at: float | None = None

    def to_api(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "type": self.type,
            "status": self.status,
            "progress": round(self.progress, 4),
            "message": self.message,
            "result": self.result,
            "error": self.error,
        }


class TaskManager:
    def __init__(self, max_workers: int) -> None:
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="engine-task")
        self._tasks: dict[str, Task] = {}
        self._by_key: dict[str, str] = {}
        self._lock = threading.Lock()

    def submit(self, task_type: str, key: str, fn: TaskFn) -> Task:
        with self._lock:
            self._prune()
            existing_id = self._by_key.get(key)
            if existing_id:
                existing = self._tasks.get(existing_id)
                if existing and existing.status != "failed":
                    return existing
            task = Task(id=uuid.uuid4().hex, type=task_type, key=key)
            self._tasks[task.id] = task
            self._by_key[key] = task.id
        self._executor.submit(self._run, task, fn)
        return task

    def get(self, task_id: str) -> Task | None:
        with self._lock:
            return self._tasks.get(task_id)

    def active_count(self) -> int:
        with self._lock:
            return sum(1 for t in self._tasks.values() if t.status in ("queued", "running"))

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False, cancel_futures=True)

    def _run(self, task: Task, fn: TaskFn) -> None:
        task.status = "running"
        task.message = "Started"
        started = time.time()

        def report(progress: float, message: str | None = None) -> None:
            # progress never goes backwards
            task.progress = max(task.progress, max(0.0, min(1.0, float(progress))))
            if message:
                task.message = message

        try:
            task.result = fn(report)
            task.progress = 1.0
            task.status = "succeeded"
            task.message = "Done"
            log.info("task %s %s succeeded in %.1fs", task.type, task.id[:8], time.time() - started)
        except EngineError as exc:
            task.error = exc.to_dict()
            task.status = "failed"
            task.message = exc.message
            log.warning("task %s %s failed: %s %s", task.type, task.id[:8], exc.code, exc.message)
        except Exception as exc:  # unexpected bug or environment failure
            log.error("task %s %s crashed:\n%s", task.type, task.id[:8], traceback.format_exc())
            task.error = EngineError("ENGINE_INTERNAL_ERROR", f"{type(exc).__name__}: {exc}", retryable=True).to_dict()
            task.status = "failed"
            task.message = "Internal error"
        finally:
            task.finished_at = time.time()

    def _prune(self) -> None:
        cutoff = time.time() - RETENTION_SECONDS
        stale = [tid for tid, t in self._tasks.items() if t.finished_at and t.finished_at < cutoff]
        for tid in stale:
            t = self._tasks.pop(tid)
            if self._by_key.get(t.key) == tid:
                del self._by_key[t.key]
