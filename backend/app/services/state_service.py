"""Central application state coordinator, WebSocket broadcaster, and persistence handler."""

import asyncio
import logging
import uuid
from collections import deque
from datetime import datetime, timezone
from typing import Any, Deque, Dict, List, Set

from fastapi import WebSocket

from app.computer_vision.occupancy_engine import OccupancyEngine
from app.computer_vision.video_pipeline import VideoPipeline
from app.config import get_settings
from app.database.mongo import mongo_manager
from app.detection.yolo_detector import YoloPersonDetector
from app.tracking.tracker import TrackPersistenceManager
from app.utils.security import cleanup_expired_uploads
from app.zones.zone_manager import ZoneManager

logger = logging.getLogger("visiondine.state")


class AppStateService:
    def __init__(self) -> None:
        settings = get_settings()
        self.detector = YoloPersonDetector()
        self.tracker_mgr = TrackPersistenceManager(
            min_persistence_frames=settings.min_track_persistence_frames
        )
        self.zone_mgr = ZoneManager()
        self.occupancy_engine = OccupancyEngine()
        self.occupancy_engine.sync_zones(self.zone_mgr.list_zones())

        self.pipeline = VideoPipeline(
            detector=self.detector,
            tracker_mgr=self.tracker_mgr,
            zone_mgr=self.zone_mgr,
            occupancy_engine=self.occupancy_engine,
        )

        self.clients: Set[WebSocket] = set()
        self._events: Deque[Dict[str, Any]] = deque(maxlen=120)
        self._heartbeat_task: asyncio.Task | None = None
        self._cleanup_task: asyncio.Task | None = None

    async def startup(self) -> None:
        loop = asyncio.get_running_loop()
        self.pipeline.bind_async_callback(loop, self.handle_pipeline_tick)

        db_ok = await mongo_manager.connect()
        if db_ok:
            # Load persisted tables/zones and runtime settings from MongoDB
            tables = await mongo_manager.get_tables()
            if tables:
                self.zone_mgr.load_from_records(tables)
                self.occupancy_engine.sync_zones(self.zone_mgr.list_zones())

            runtime_cfg = await mongo_manager.get_runtime_settings()
            if runtime_cfg:
                self.occupancy_engine.configure(
                    confirm_seconds=runtime_cfg.get("occupancy_confirm_seconds"),
                    release_seconds=runtime_cfg.get("occupancy_release_seconds"),
                )
                if runtime_cfg.get("min_track_persistence_frames") is not None:
                    self.tracker_mgr.set_min_persistence(runtime_cfg["min_track_persistence_frames"])
                self.detector.update_params(
                    confidence_threshold=runtime_cfg.get("confidence_threshold"),
                    iou_threshold=runtime_cfg.get("iou_threshold"),
                    tracker=runtime_cfg.get("tracker"),
                    inference_fps=runtime_cfg.get("inference_fps"),
                )
                self.pipeline.show_confidence = bool(runtime_cfg.get("show_confidence_overlay", True))
                self.pipeline.show_track_ids = bool(runtime_cfg.get("show_track_ids", True))

            recent_db_events = (
                await mongo_manager.db.detection_events.find({}, {"_id": 0})
                .sort("timestamp", -1)
                .limit(40)
                .to_list(length=40)
            )
            for evt in reversed(recent_db_events):
                self._events.append(self._serialize_event(evt))

        # Load YOLO model in background thread so FastAPI startup stays responsive
        asyncio.create_task(self._init_model_async())
        self._heartbeat_task = asyncio.create_task(self._heartbeat_loop())
        self._cleanup_task = asyncio.create_task(self._retention_cleanup_loop())

    async def _init_model_async(self) -> None:
        status = await asyncio.to_thread(self.detector.load_model)
        evt = {
            "event_id": f"EVT-{uuid.uuid4().hex[:10].upper()}",
            "timestamp": datetime.now(timezone.utc),
            "category": "model",
            "table_id": None,
            "camera_id": "SYSTEM",
            "description": (
                f"AI engine loaded: {status.active_model} on {status.device}."
                if status.is_loaded
                else f"AI engine unavailable: {status.load_error}"
            ),
            "metadata": {
                "requested_model": status.requested_model,
                "active_model": status.active_model,
                "is_fallback": status.is_fallback,
            },
        }
        await self.record_event(evt)
        await self.broadcast_telemetry()

    async def shutdown(self) -> None:
        if self._heartbeat_task:
            self._heartbeat_task.cancel()
        if self._cleanup_task:
            self._cleanup_task.cancel()
        self.pipeline.stop(finalize_sessions=True)
        await mongo_manager.close()

    async def _heartbeat_loop(self) -> None:
        while True:
            try:
                await asyncio.sleep(1.0)
                if self.clients:
                    await self.broadcast_telemetry()
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.debug("Heartbeat loop error: %s", exc)

    async def _retention_cleanup_loop(self) -> None:
        settings = get_settings()
        upload_dir = settings.resolve_path(settings.upload_dir)
        while True:
            try:
                cleanup_expired_uploads(upload_dir, settings.retention_hours)
                await asyncio.sleep(1800)
            except asyncio.CancelledError:
                break
            except Exception:
                await asyncio.sleep(1800)

    async def handle_pipeline_tick(self, payload: Dict[str, Any]) -> None:
        sessions = payload.get("completed_sessions", [])
        events = payload.get("events", [])

        for session in sessions:
            await mongo_manager.save_occupancy_session(session)

        for evt in events:
            await self.record_event(evt)

        await self.broadcast_telemetry(detections=payload.get("detections"))

    async def record_event(self, event: Dict[str, Any]) -> None:
        serialized = self._serialize_event(event)
        self._events.append(serialized)
        await mongo_manager.save_detection_event(event)

    @staticmethod
    def _serialize_event(event: Dict[str, Any]) -> Dict[str, Any]:
        ts = event.get("timestamp")
        if isinstance(ts, datetime):
            ts_str = ts.isoformat()
        else:
            ts_str = str(ts) if ts else datetime.now(timezone.utc).isoformat()
        return {
            "event_id": event.get("event_id", ""),
            "timestamp": ts_str,
            "category": event.get("category", "system"),
            "table_id": event.get("table_id"),
            "camera_id": event.get("camera_id", "CAM-01"),
            "description": event.get("description", ""),
            "metadata": event.get("metadata", {}),
        }

    def get_recent_events(self, limit: int = 40) -> List[Dict[str, Any]]:
        items = list(self._events)
        return list(reversed(items[-limit:]))

    def build_telemetry_payload(self, detections: List[Dict[str, Any]] | None = None) -> Dict[str, Any]:
        dets = detections if detections is not None else self.pipeline.get_latest_detections()
        return {
            "type": "telemetry",
            "server_time": datetime.now(timezone.utc).isoformat(),
            "stats": self.occupancy_engine.get_dashboard_stats(),
            "tables": self.occupancy_engine.get_snapshot(),
            "detections": dets,
            "camera": self.pipeline.get_status(),
            "model": self.detector.get_status_dict(),
            "database_connected": mongo_manager.connected,
            "recent_events": self.get_recent_events(25),
        }

    async def register_ws(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)
        await ws.send_json(self.build_telemetry_payload())

    def unregister_ws(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def broadcast_telemetry(self, detections: List[Dict[str, Any]] | None = None) -> None:
        if not self.clients:
            return
        payload = self.build_telemetry_payload(detections=detections)
        dead: List[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)


app_state = AppStateService()
