import os
from pathlib import Path

from dotenv import load_dotenv


def load_backend_env() -> None:
    """
    Load backend environment profile.

    Priority:
    1) backend/.env.<BACKEND_ENV>   (default BACKEND_ENV=local, e.g. .env.prod)
    2) backend/.env                 (optional local override; gitignored)

    Existing process environment variables are never overridden.
    Docker Compose injects env_file vars before Python starts; dotenv fills gaps only.
    """
    base = Path(__file__).parent
    profile = os.getenv("BACKEND_ENV", "local").strip().lower()

    profiled_file = base / f".env.{profile}"
    if profiled_file.exists():
        load_dotenv(profiled_file, override=False)

    legacy_file = base / ".env"
    if legacy_file.exists():
        load_dotenv(legacy_file, override=False)
