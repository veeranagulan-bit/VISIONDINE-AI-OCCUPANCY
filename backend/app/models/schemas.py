"""Pydantic schemas for VisionDine AI APIs, WebSocket events, and database entities."""

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field, field_validator


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class OccupancyStatus(str, Enum):
    FREE = "FREE"
    OCCUPIED = "OCCUPIED"


class SourceType(str, Enum):
    RTSP = "rtsp"
    WEBCAM = "webcam"
    VIDEO = "video"


class Point2D(BaseModel):
    x: float = Field(..., ge=0)
    y: float = Field(..., ge=0)


class ZoneConfig(BaseModel):
    table_id: str = Field(..., min_length=2, max_length=24)
    name: str = Field(default="", max_length=64)
    camera_id: str = Field(default="CAM-01", max_length=32)
    points: List[List[float]] = Field(..., min_length=3)
    reference_width: int = Field(default=1280, ge=64, le=7680)
    reference_height: int = Field(default=720, ge=64, le=4320)
    capacity: int = Field(default=4, ge=1, le=20)
    enabled: bool = True

    @field_validator("table_id")
    @classmethod
    def normalize_table_id(cls, v: str) -> str:
        return v.strip().upper()

    @field_validator("points")
    @classmethod
    def validate_points(cls, v: List[List[float]]) -> List[List[float]]:
        if len(v) < 3:
            raise ValueError("Polygon zone must have at least 3 vertices.")
        for pt in v:
            if len(pt) != 2:
                raise ValueError("Each polygon vertex must be [x, y].")
            if pt[0] < 0 or pt[1] < 0:
                raise ValueError("Polygon coordinates must be non-negative.")
        return v


class ZoneUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=64)
    camera_id: Optional[str] = Field(default=None, max_length=32)
    points: Optional[List[List[float]]] = Field(default=None, min_length=3)
    reference_width: Optional[int] = Field(default=None, ge=64, le=7680)
    reference_height: Optional[int] = Field(default=None, ge=64, le=4320)
    capacity: Optional[int] = Field(default=None, ge=1, le=20)
    enabled: Optional[bool] = None


class TableCreateRequest(BaseModel):
    table_id: str = Field(..., min_length=2, max_length=24)
    name: str = Field(default="", max_length=64)
    camera_id: str = Field(default="CAM-01", max_length=32)
    capacity: int = Field(default=4, ge=1, le=20)
    points: Optional[List[List[float]]] = None
    reference_width: int = Field(default=1280, ge=64, le=7680)
    reference_height: int = Field(default=720, ge=64, le=4320)

    @field_validator("table_id")
    @classmethod
    def normalize_table_id(cls, v: str) -> str:
        return v.strip().upper()


class TableUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=64)
    camera_id: Optional[str] = Field(default=None, max_length=32)
    capacity: Optional[int] = Field(default=None, ge=1, le=20)
    enabled: Optional[bool] = None


class TableLiveState(BaseModel):
    table_id: str
    name: str
    camera_id: str
    capacity: int = 4
    status: OccupancyStatus = OccupancyStatus.FREE
    person_count: int = 0
    occupancy_start_time: Optional[datetime] = None
    occupancy_end_time: Optional[datetime] = None
    duration_seconds: float = 0.0
    current_session_id: Optional[str] = None
    last_session_duration: Optional[float] = None
    last_session_end_time: Optional[datetime] = None
    zone_points: List[List[float]] = Field(default_factory=list)
    reference_width: int = 1280
    reference_height: int = 720
    pending_state: Optional[str] = None
    pending_progress: float = 0.0


class CameraCreateRequest(BaseModel):
    camera_id: str = Field(..., min_length=2, max_length=32)
    name: str = Field(..., min_length=1, max_length=64)
    source_type: SourceType = SourceType.RTSP
    rtsp_url: Optional[str] = None
    webcam_index: int = Field(default=0, ge=0, le=16)
    resolution: str = Field(default="1280x720")
    assigned_tables: List[str] = Field(default_factory=list)

    @field_validator("camera_id")
    @classmethod
    def normalize_camera_id(cls, v: str) -> str:
        return v.strip().upper()


class CameraStartRequest(BaseModel):
    camera_id: str = "CAM-01"
    source_type: SourceType = SourceType.VIDEO
    source: Optional[str] = None
    webcam_index: int = Field(default=0, ge=0, le=16)
    loop_video: bool = True


class CameraPublic(BaseModel):
    camera_id: str
    name: str
    source_type: SourceType
    masked_url: str = ""
    webcam_index: int = 0
    status: Literal["connected", "disconnected", "paused", "error", "connecting"] = "disconnected"
    resolution: str = "1280x720"
    fps: float = 0.0
    assigned_tables: List[str] = Field(default_factory=list)
    last_error: Optional[str] = None
    updated_at: datetime = Field(default_factory=utc_now)


class DetectionBox(BaseModel):
    track_id: int
    bbox: List[float]  # [x1, y1, x2, y2] in active frame coords
    foot_point: List[float]  # [fx, fy]
    confidence: float
    table_id: Optional[str] = None
    persistence_frames: int = 1


class ActivityEvent(BaseModel):
    event_id: str
    timestamp: datetime = Field(default_factory=utc_now)
    category: Literal["detection", "occupancy", "system", "camera", "model"]
    table_id: Optional[str] = None
    camera_id: str = "CAM-01"
    description: str
    metadata: Dict[str, Any] = Field(default_factory=dict)


class ModelLoadRequest(BaseModel):
    model_path: Optional[str] = None
    confidence_threshold: Optional[float] = Field(default=None, ge=0.05, le=0.95)
    iou_threshold: Optional[float] = Field(default=None, ge=0.1, le=0.95)
    tracker: Optional[Literal["botsort.yaml", "bytetrack.yaml"]] = None
    inference_fps: Optional[int] = Field(default=None, ge=1, le=60)
    allow_fallback: Optional[bool] = None
    device: Optional[str] = None


class SystemSettingsUpdate(BaseModel):
    occupancy_confirm_seconds: Optional[float] = Field(default=None, ge=0.0, le=30.0)
    occupancy_release_seconds: Optional[float] = Field(default=None, ge=0.0, le=60.0)
    min_track_persistence_frames: Optional[int] = Field(default=None, ge=1, le=30)
    confidence_threshold: Optional[float] = Field(default=None, ge=0.05, le=0.95)
    inference_fps: Optional[int] = Field(default=None, ge=1, le=60)
    tracker: Optional[Literal["botsort.yaml", "bytetrack.yaml"]] = None
    retention_hours: Optional[int] = Field(default=None, ge=1, le=720)
    show_confidence_overlay: Optional[bool] = None
    show_track_ids: Optional[bool] = None
    privacy_mode: Optional[bool] = None
