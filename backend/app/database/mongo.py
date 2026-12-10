"""Async MongoDB connection, index management, and default configuration seeding."""

import asyncio
import json
import logging
import socket
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase
from pymongo import ASCENDING, DESCENDING
from pymongo.errors import PyMongoError

from app.config import get_settings
from app.utils.security import mask_rtsp_url

logger = logging.getLogger("visiondine.database")


class MongoManager:
    def __init__(self) -> None:
        self.client: Optional[AsyncIOMotorClient] = None
        self.db: Optional[AsyncIOMotorDatabase] = None
        self.connected: bool = False
        self.last_error: Optional[str] = None

    @staticmethod
    async def _tcp_probe(uri: str) -> Optional[str]:
        """Fail fast on local/direct MongoDB TCP endpoints if refused or firewalled."""
        try:
            parsed = urlparse(uri)
            if parsed.scheme != "mongodb" or not parsed.hostname:
                return None
            host = parsed.hostname
            port = parsed.port or 27017

            def _sync_probe() -> Optional[str]:
                with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                    sock.settimeout(1.5)
                    code = sock.connect_ex((host, port))
                    if code != 0:
                        return f"TCP connect to {host}:{port} failed (code {code})"
                return None

            return await asyncio.to_thread(_sync_probe)
        except Exception as exc:
            return f"TCP probe to MongoDB failed: {exc}"

    async def connect(self) -> bool:
        settings = get_settings()
        probe_err = await self._tcp_probe(settings.mongodb_uri)
        if probe_err:
            self.connected = False
            self.last_error = probe_err
            logger.warning("MongoDB connection skipped: %s", probe_err)
            return False

        try:
            self.client = AsyncIOMotorClient(
                settings.mongodb_uri,
                serverSelectionTimeoutMS=2500,
                connectTimeoutMS=2500,
                socketTimeoutMS=5000,
            )
            await asyncio.wait_for(self.client.admin.command("ping"), timeout=3.0)
            self.db = self.client[settings.mongodb_db_name]
            self.connected = True
            self.last_error = None
            await self._ensure_indexes()
            await self._seed_defaults()
            logger.info("Connected to MongoDB database '%s'", settings.mongodb_db_name)
            return True
        except Exception as exc:
            self.connected = False
            self.last_error = str(exc)
            logger.warning("MongoDB connection failed: %s", exc)
            return False

    async def ping(self) -> bool:
        settings = get_settings()
        probe_err = await self._tcp_probe(settings.mongodb_uri)
        if probe_err:
            self.connected = False
            self.last_error = probe_err
            return False

        if not self.client:
            return await self.connect()
        try:
            await asyncio.wait_for(self.client.admin.command("ping"), timeout=2.5)
            if not self.connected:
                self.connected = True
                self.last_error = None
                await self._ensure_indexes()
                await self._seed_defaults()
            return True
        except Exception as exc:
            self.connected = False
            self.last_error = str(exc)
            return False

    async def close(self) -> None:
        if self.client is not None:
            self.client.close()
            self.client = None
            self.db = None
            self.connected = False

    async def _ensure_indexes(self) -> None:
        if self.db is None:
            return
        await self.db.tables.create_index([("table_id", ASCENDING)], unique=True)
        await self.db.tables.create_index([("camera_id", ASCENDING)])
        await self.db.cameras.create_index([("camera_id", ASCENDING)], unique=True)
        await self.db.occupancy_sessions.create_index([("session_id", ASCENDING)], unique=True)
        await self.db.occupancy_sessions.create_index([("table_id", ASCENDING), ("start_time", DESCENDING)])
        await self.db.occupancy_sessions.create_index([("start_time", DESCENDING), ("end_time", DESCENDING)])
        await self.db.detection_events.create_index([("timestamp", DESCENDING)])
        await self.db.detection_events.create_index([("table_id", ASCENDING), ("timestamp", DESCENDING)])
        await self.db.system_settings.create_index([("key", ASCENDING)], unique=True)

    async def _seed_defaults(self) -> None:
        if self.db is None:
            return
        settings = get_settings()
        zones_file = settings.resolve_path(settings.config_dir) / "default_zones.json"

        # Seed default tables/zones only if collection is empty
        existing_tables = await self.db.tables.count_documents({})
        if existing_tables == 0 and zones_file.exists():
            raw = json.loads(zones_file.read_text(encoding="utf-8"))
            zones = raw.get("zones", [])
            now = datetime.now(timezone.utc)
            docs = []
            for z in zones:
                docs.append(
                    {
                        "table_id": z["table_id"].upper(),
                        "name": z.get("name", f"Table {z['table_id']}"),
                        "camera_id": z.get("camera_id", "CAM-01").upper(),
                        "capacity": int(z.get("capacity", 4)),
                        "points": z["points"],
                        "reference_width": int(z.get("reference_width", 1280)),
                        "reference_height": int(z.get("reference_height", 720)),
                        "enabled": bool(z.get("enabled", True)),
                        "created_at": now,
                        "updated_at": now,
                    }
                )
            if docs:
                await self.db.tables.insert_many(docs)

        # Seed primary camera CAM-01 if collection is empty
        existing_cams = await self.db.cameras.count_documents({})
        if existing_cams == 0:
            now = datetime.now(timezone.utc)
            await self.db.cameras.insert_one(
                {
                    "camera_id": "CAM-01",
                    "name": "Main Dining Overhead",
                    "source_type": "video",
                    "rtsp_url": "",
                    "masked_url": "",
                    "webcam_index": 0,
                    "status": "disconnected",
                    "resolution": "1280x720",
                    "fps": 0.0,
                    "assigned_tables": ["T01", "T02", "T03", "T04", "T05", "T06"],
                    "last_error": None,
                    "created_at": now,
                    "updated_at": now,
                }
            )

        # Seed system settings if missing
        existing_cfg = await self.db.system_settings.find_one({"key": "runtime_config"})
        if not existing_cfg:
            await self.db.system_settings.insert_one(
                {
                    "key": "runtime_config",
                    "occupancy_confirm_seconds": settings.occupancy_confirm_seconds,
                    "occupancy_release_seconds": settings.occupancy_release_seconds,
                    "min_track_persistence_frames": settings.min_track_persistence_frames,
                    "confidence_threshold": settings.yolo_confidence_threshold,
                    "iou_threshold": settings.yolo_iou_threshold,
                    "inference_fps": settings.yolo_inference_fps,
                    "tracker": settings.yolo_tracker,
                    "retention_hours": settings.retention_hours,
                    "show_confidence_overlay": True,
                    "show_track_ids": True,
                    "privacy_mode": True,
                    "updated_at": datetime.now(timezone.utc),
                }
            )

    async def get_tables(self) -> List[Dict[str, Any]]:
        if not self.connected or self.db is None:
            return []
        try:
            cursor = self.db.tables.find({}, {"_id": 0}).sort("table_id", ASCENDING)
            return await cursor.to_list(length=200)
        except PyMongoError as exc:
            logger.error("Failed reading tables: %s", exc)
            return []

    async def upsert_table(self, doc: Dict[str, Any]) -> bool:
        if not self.connected or self.db is None:
            return False
        now = datetime.now(timezone.utc)
        payload = {**doc, "updated_at": now}
        await self.db.tables.update_one(
            {"table_id": doc["table_id"]},
            {"$set": payload, "$setOnInsert": {"created_at": now}},
            upsert=True,
        )
        return True

    async def delete_table(self, table_id: str) -> bool:
        if not self.connected or self.db is None:
            return False
        res = await self.db.tables.delete_one({"table_id": table_id.upper()})
        return res.deleted_count > 0

    async def get_cameras(self, include_secrets: bool = False) -> List[Dict[str, Any]]:
        if not self.connected or self.db is None:
            return []
        projection: Dict[str, int] = {"_id": 0}
        if not include_secrets:
            projection["rtsp_url"] = 0
        cursor = self.db.cameras.find({}, projection).sort("camera_id", ASCENDING)
        return await cursor.to_list(length=100)

    async def upsert_camera(self, doc: Dict[str, Any]) -> bool:
        if not self.connected or self.db is None:
            return False
        now = datetime.now(timezone.utc)
        payload = {**doc, "updated_at": now}
        if "rtsp_url" in payload:
            payload["masked_url"] = mask_rtsp_url(payload["rtsp_url"])
        await self.db.cameras.update_one(
            {"camera_id": doc["camera_id"]},
            {"$set": payload, "$setOnInsert": {"created_at": now}},
            upsert=True,
        )
        return True

    async def delete_camera(self, camera_id: str) -> bool:
        if not self.connected or self.db is None:
            return False
        res = await self.db.cameras.delete_one({"camera_id": camera_id.upper()})
        return res.deleted_count > 0

    async def save_occupancy_session(self, session: Dict[str, Any]) -> bool:
        if not self.connected or self.db is None:
            return False
        try:
            await self.db.occupancy_sessions.update_one(
                {"session_id": session["session_id"]},
                {"$setOnInsert": session},
                upsert=True,
            )
            return True
        except PyMongoError as exc:
            logger.error("Failed saving occupancy session: %s", exc)
            return False

    async def save_detection_event(self, event: Dict[str, Any]) -> bool:
        if not self.connected or self.db is None:
            return False
        try:
            await self.db.detection_events.insert_one(dict(event))
            return True
        except PyMongoError as exc:
            logger.error("Failed saving detection event: %s", exc)
            return False

    async def get_runtime_settings(self) -> Optional[Dict[str, Any]]:
        if not self.connected or self.db is None:
            return None
        return await self.db.system_settings.find_one({"key": "runtime_config"}, {"_id": 0})

    async def update_runtime_settings(self, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        if not self.connected or self.db is None:
            return None
        updates = {k: v for k, v in updates.items() if v is not None}
        updates["updated_at"] = datetime.now(timezone.utc)
        await self.db.system_settings.update_one(
            {"key": "runtime_config"},
            {"$set": updates},
            upsert=True,
        )
        return await self.get_runtime_settings()


mongo_manager = MongoManager()
