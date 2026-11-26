"""`python -m app` starts the engine on VIDEO_ENGINE_HOST:VIDEO_ENGINE_PORT."""
import uvicorn

from .config import get_settings

if __name__ == "__main__":
    s = get_settings()
    uvicorn.run("app.main:app", host=s.host, port=s.port, log_level="info", workers=1)
