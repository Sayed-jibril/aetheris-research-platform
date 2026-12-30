from pathlib import Path
from pydantic_settings import BaseSettings


BASE_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = BASE_DIR / "data"
UPLOAD_DIR = DATA_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


class Settings(BaseSettings):
    app_name: str = "Evidelo Research Intelligence"
    app_version: str = "1.0.0"
    database_url: str = f"sqlite+aiosqlite:///{(DATA_DIR / 'research_platform.db').as_posix()}"
    ollama_base_url: str = "http://localhost:11434"
    default_llm_model: str = "qwen2.5:1.5b"
    default_embed_model: str = "nomic-embed-text:latest"
    nvidia_api_key: str = ""
    nvidia_model: str = "nvidia/nemotron-3.5-lightning-30b-a3b"
    nvidia_embed_model: str = "nvidia/nv-embedqa-mistral-7b-v2"
    openrouter_api_key: str = ""
    openrouter_model: str = "openrouter/free"
    mistral_api_key: str = ""
    mistral_api_key_backup: str = ""
    mistral_model: str = "mistral-small-latest"
    semantic_scholar_api_key: str = ""
    polite_email: str = "research-platform@example.org"
    upload_dir: Path = UPLOAD_DIR
    cors_origins: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]

    model_config = {"env_prefix": "AETHERIS_", "env_file": str(Path(__file__).resolve().parent.parent / ".env"), "extra": "ignore"}


settings = Settings()
