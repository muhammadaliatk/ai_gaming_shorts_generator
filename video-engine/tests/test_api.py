import time

import pytest
from fastapi.testclient import TestClient

from app.main import app
from conftest import make_image, rel

H = {"x-engine-token": "test-token"}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def wait(client, task_id, timeout=60):
    end = time.time() + timeout
    while time.time() < end:
        t = client.get(f"/v1/tasks/{task_id}", headers=H).json()
        if t["status"] in ("succeeded", "failed"):
            return t
        time.sleep(0.2)
    raise AssertionError("task did not finish")


def test_requires_token(client):
    assert client.get("/health").status_code == 401
    assert client.get("/health", headers={"x-engine-token": "wrong"}).status_code == 401
    r = client.get("/health", headers=H)
    assert r.status_code == 200 and r.json()["ffmpeg"]["available"] is True


def test_prepare_images_task(client, work):
    paths = [rel(make_image(work / f"i{i}.jpg", 1280, 720, seed=i)) for i in range(5)]
    body = {"key": "t1", "payload": {"imagePaths": paths, "workDir": rel(work), "segments": [], "voiceDuration": 30}}
    task = client.post("/v1/tasks/prepare-images", json=body, headers=H).json()
    # idempotent: same key returns same task
    again = client.post("/v1/tasks/prepare-images", json=body, headers=H).json()
    assert again["id"] == task["id"]
    done = wait(client, task["id"])
    assert done["status"] == "succeeded", done
    scenes = done["result"]["scenes"]
    assert len(scenes) == 5 and scenes[-1]["end"] == 60
    assert scenes[0]["clipDuration"] == pytest.approx(12.6)


def test_invalid_payload_and_unknown_task(client):
    r = client.post("/v1/tasks/prepare-images", json={"key": "k", "payload": {"imagePaths": ["a"]}}, headers=H)
    assert r.status_code == 422 and r.json()["error"]["code"] == "INVALID_PAYLOAD"
    r = client.post("/v1/tasks/do-evil", json={"key": "k", "payload": {}}, headers=H)
    assert r.status_code == 404
    r = client.get("/v1/tasks/does-not-exist", headers=H)
    assert r.status_code == 404 and r.json()["error"]["retryable"] is True


def test_traversal_rejected_in_task(client, work):
    body = {"key": "evil", "payload": {"imagePath": "../../secrets.jpg", "outputPath": "temp/x.mp4", "duration": 1}}
    task = client.post("/v1/tasks/cinematic-clip", json=body, headers=H).json()
    done = wait(client, task["id"])
    assert done["status"] == "failed" and done["error"]["code"] == "UNSAFE_PATH"


def test_missing_file_fails_cleanly(client, work):
    body = {"key": "missing", "payload": {"audioPath": "audio/none/voice.webm", "workDir": rel(work)}}
    task = client.post("/v1/tasks/voice-analyze", json=body, headers=H).json()
    done = wait(client, task["id"])
    assert done["status"] == "failed" and done["error"]["code"] == "FILE_MISSING"


def test_probe(client, work):
    img = make_image(work / "p.jpg", 640, 480)
    r = client.post("/v1/probe", json={"path": rel(img)}, headers=H)
    assert r.status_code == 200 and r.json()["width"] == 640
