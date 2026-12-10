"""Application configuration loaded from environment variables."""

import os
from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[2]
os.environ.setdefault("YOLO_CONFIG_DIR", str(PROJECT_ROOT / "models" / ".ultralytics"))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(PROJECT_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "VisionDine AI"
    app_env: str = "development"
    host: str = "0.0.0.0"
    port: int = 8000
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # MongoDB
    mongodb_uri: str = "mongodb://localhost:27017"
    mongodb_db_name: str = "visiondine_ai"

    # YOLO & Computer Vision
    yolo_model_path: str = "models/yolo26x.pt"
    yolo_fallback_model_path: str = "models/yolo11n.pt"
    yolo_allow_fallback: bool = True
    yolo_confidence_threshold: float = Field(default=0.28, ge=0.05, le=0.95)
    yolo_iou_threshold: float = Field(default=0.50, ge=0.1, le=0.95)
    yolo_tracker: str = "bytetrack.yaml"
    yolo_inference_fps: int = Field(default=10, ge=1, le=60)
    yolo_device: str = "auto"

    # Occupancy State Machine
    occupancy_confirm_seconds: float = Field(default=1.5, ge=0.0, le=30.0)
    occupancy_release_seconds: float = Field(default=4.0, ge=0.0, le=60.0)
    min_track_persistence_frames: int = Field(default=2, ge=1, le=30)

    # Storage & Privacy
    max_upload_size_mb: int = Field(default=250, ge=1, le=2048)
    retention_hours: int = Field(default=24, ge=1, le=720)
    save_processed_footage: bool = False
    upload_dir: str = "uploads"
    config_dir: str = "config"
    models_dir: str = "models"

    @property
    def cors_origin_list(self) -> List[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    def resolve_path(self, relative_or_abs: str) -> Path:
        p = Path(relative_or_abs)
        return p if p.is_absolute() else PROJECT_ROOT / p


@lru_cache
def get_settings() -> Settings:
    return Settings()
