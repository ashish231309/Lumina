import os
from pathlib import Path


def _data_dir() -> Path:
    configured = os.getenv("LUMINA_DATA_DIR")
    if configured:
        return Path(configured).expanduser().resolve()
    # On InstaBox, home is /data/home, so this is persistent across pauses.
    return (Path.home() / ".lumina-data").expanduser().resolve()


DATA_DIR = _data_dir()
DB_PATH = DATA_DIR / "lumina.db"
ATTACHMENTS_DIR = DATA_DIR / "attachments"
WORKSPACES_DIR = DATA_DIR / "workspaces"
GENERATED_DIR = DATA_DIR / "generated"

for directory in (DATA_DIR, ATTACHMENTS_DIR, WORKSPACES_DIR, GENERATED_DIR):
    directory.mkdir(parents=True, exist_ok=True)

OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "huihui_ai/qwen3.5-abliterated:4B")
FAL_KEY = os.getenv("FAL_KEY", "")
BFL_KEY = os.getenv("BFL_KEY", "")
IMAGE_PROVIDER = os.getenv("IMAGE_PROVIDER", "fal").lower()
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_BYTES", str(20 * 1024 * 1024)))
MAX_TEXT_CHARS = int(os.getenv("MAX_TEXT_CHARS", "20000"))
REQUEST_TIMEOUT_SECONDS = int(os.getenv("REQUEST_TIMEOUT_SECONDS", "300"))
LUMINA_PASSWORD = os.getenv("LUMINA_PASSWORD", "")
AUTH_COOKIE_SECURE = os.getenv("LUMINA_SECURE_COOKIE", "false").lower() in {"1", "true", "yes"}
AUTH_SESSION_HOURS = int(os.getenv("LUMINA_SESSION_HOURS", "168"))
