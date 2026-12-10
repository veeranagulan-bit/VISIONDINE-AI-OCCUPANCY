"""REST API routes for VisionDine AI."""

import asyncio
import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import cv2
import numpy as np
from fastapi import APIRouter, File, HTTPException, Query, Response, UploadFile
from fastapi.responses import StreamingResponse
from pymongo import DESCENDING

from app.config import get_settings
from app.database.mongo import mongo_manager
from app.models.schemas import (
    CameraCreateRequest,
    CameraStartRequest,
    ModelLoadRequest,
    SourceType,
    SystemSettingsUpdate,
    TableCreateRequest,
    TableUpdateRequest,
    ZoneConfig,
    ZoneUpdateRequest,
)
from app.services.analytics_service import (
    compute_analytics,
    fetch_sessions,
    resolve_date_range,
    sessions_to_csv,
)
from app.services.state_service import app_state
from app.utils.security import mask_rtsp_url, sanitize_filename, validate_video_upload

router = APIRouter(prefix="/api")


@router.get("/health")
async def health_check() -> Dict[str, Any]:
    db_ok = await mongo_manager.ping()
    model_status = app_state.detector.get_status_dict()
    cam_status = app_state.pipeline.get_status()
    return {
        "status": "ok",
        "server_time": datetime.now(timezone.utc).isoformat(),
        "services": {
            "backend": {"ready": True, "label": "FastAPI Operational"},
            "database": {
                "ready": db_ok,
                "label": "MongoDB Connected" if db_ok else "MongoDB Offline",
                "error": mongo_manager.last_error,
            },
            "ai_model": {
                "ready": model_status["is_loaded"],
                "loading": model_status["is_loading"],
                "active_model": model_status["active_model"],
                "requested_model": model_status["requested_model"],
                "is_fallback": model_status["is_fallback"],
                "error": model_status["load_error"],
            },
            "camera": {
                "ready": cam_status["status"] == "connected",
                "status": cam_status["status"],
                "camera_id": cam_status["camera_id"],
                "error": cam_status["last_error"],
            },
        },
        "stats": app_state.occupancy_engine.get_dashboard_stats(),
    }


# ---------------------------------------------------------------------------
# Tables & Live Occupancy
# ---------------------------------------------------------------------------
@router.get("/tables")
async def list_tables() -> Dict[str, Any]:
    return {
        "server_time": datetime.now(timezone.utc).isoformat(),
        "tables": app_state.occupancy_engine.get_snapshot(),
        "stats": app_state.occupancy_engine.get_dashboard_stats(),
    }


@router.post("/tables")
async def create_table(payload: TableCreateRequest) -> Dict[str, Any]:
    existing = app_state.zone_mgr.get_zone(payload.table_id)
    if existing:
        raise HTTPException(status_code=409, detail=f"Table {payload.table_id} already exists.")

    default_pts = payload.points or [[120.0, 120.0], [340.0, 120.0], [340.0, 300.0], [120.0, 300.0]]
    try:
        zone = app_state.zone_mgr.upsert_zone(
            {
                "table_id": payload.table_id,
                "name": payload.name or f"Table {payload.table_id}",
                "camera_id": payload.camera_id,
                "capacity": payload.capacity,
                "points": default_pts,
                "reference_width": payload.reference_width,
                "reference_height": payload.reference_height,
                "enabled": True,
            }
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    app_state.occupancy_engine.sync_zones(app_state.zone_mgr.list_zones())
    await mongo_manager.upsert_table(zone)
    await app_state.broadcast_telemetry()
    return {"table": zone, "tables": app_state.occupancy_engine.get_snapshot()}


@router.put("/tables/{table_id}")
async def update_table(table_id: str, payload: TableUpdateRequest) -> Dict[str, Any]:
    tid = table_id.strip().upper()
    existing = app_state.zone_mgr.get_zone(tid)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Table {tid} not found.")

    updated = {**existing}
    if payload.name is not None:
        updated["name"] = payload.name
    if payload.camera_id is not None:
        updated["camera_id"] = payload.camera_id.strip().upper()
    if payload.capacity is not None:
        updated["capacity"] = payload.capacity
    if payload.enabled is not None:
        updated["enabled"] = payload.enabled

    saved = app_state.zone_mgr.upsert_zone(updated)
    app_state.occupancy_engine.sync_zones(app_state.zone_mgr.list_zones())
    await mongo_manager.upsert_table(saved)
    await app_state.broadcast_telemetry()
    return {"table": saved, "tables": app_state.occupancy_engine.get_snapshot()}


@router.delete("/tables/{table_id}")
async def delete_table(table_id: str) -> Dict[str, Any]:
    tid = table_id.strip().upper()
    if not app_state.zone_mgr.delete_zone(tid):
        raise HTTPException(status_code=404, detail=f"Table {tid} not found.")
    app_state.occupancy_engine.sync_zones(app_state.zone_mgr.list_zones())
    await mongo_manager.delete_table(tid)
    await app_state.broadcast_telemetry()
    return {"deleted": tid, "tables": app_state.occupancy_engine.get_snapshot()}


@router.get("/occupancy/current")
async def current_occupancy() -> Dict[str, Any]:
    return {
        "server_time": datetime.now(timezone.utc).isoformat(),
        "stats": app_state.occupancy_engine.get_dashboard_stats(),
        "tables": app_state.occupancy_engine.get_snapshot(),
        "detections": app_state.pipeline.get_latest_detections(),
    }


@router.get("/occupancy/history")
async def occupancy_history(
    table_id: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=15, ge=1, le=200),
) -> Dict[str, Any]:
    if not mongo_manager.connected or mongo_manager.db is None:
        return {
            "database_connected": False,
            "items": [],
            "total": 0,
            "page": page,
            "page_size": page_size,
            "total_pages": 1,
        }

    query: Dict[str, Any] = {}
    if table_id and table_id.upper() != "ALL":
        query["table_id"] = table_id.strip().upper()

    if start_date or end_date:
        date_filter: Dict[str, Any] = {}
        if start_date:
            try:
                s = datetime.fromisoformat(start_date.replace("Z", "+00:00"))
                if s.tzinfo is None:
                    s = s.replace(tzinfo=timezone.utc)
                date_filter["$gte"] = s
            except ValueError:
                pass
        if end_date:
            try:
                e = datetime.fromisoformat(end_date.replace("Z", "+00:00"))
                if e.tzinfo is None:
                    e = e.replace(tzinfo=timezone.utc)
                if e.hour == 0 and e.minute == 0 and e.second == 0:
                    e = e.replace(hour=23, minute=59, second=59)
                date_filter["$lte"] = e
            except ValueError:
                pass
        if date_filter:
            query["start_time"] = date_filter

    if search and search.strip():
        q = search.strip()
        query["$or"] = [
            {"session_id": {"$regex": q, "$options": "i"}},
            {"table_id": {"$regex": q, "$options": "i"}},
            {"camera_id": {"$regex": q, "$options": "i"}},
        ]

    total = await mongo_manager.db.occupancy_sessions.count_documents(query)
    skip = (page - 1) * page_size
    docs = (
        await mongo_manager.db.occupancy_sessions.find(query, {"_id": 0})
        .sort("start_time", DESCENDING)
        .skip(skip)
        .limit(page_size)
        .to_list(length=page_size)
    )
    for d in docs:
        if isinstance(d.get("start_time"), datetime):
            d["start_time"] = d["start_time"].isoformat()
        if isinstance(d.get("end_time"), datetime):
            d["end_time"] = d["end_time"].isoformat()

    total_pages = max(1, (total + page_size - 1) // page_size)
    return {
        "database_connected": True,
        "items": docs,
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


@router.get("/occupancy/history/export")
async def export_history_csv(
    table_id: Optional[str] = Query(default=None),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
) -> Response:
    start, end = resolve_date_range("custom" if (start_date and end_date) else "30d", start_date, end_date)
    sessions = await fetch_sessions(start, end, table_id=table_id)
    csv_data = sessions_to_csv(sessions)
    return Response(
        content=csv_data,
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="visiondine_occupancy_history.csv"'},
    )


# ---------------------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------------------
@router.get("/analytics")
async def get_analytics(
    range: str = Query(default="7d", pattern="^(today|7d|30d|custom)$"),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
) -> Dict[str, Any]:
    return await compute_analytics(range_key=range, start_date=start_date, end_date=end_date)


@router.get("/analytics/export")
async def export_analytics_csv(
    range: str = Query(default="7d", pattern="^(today|7d|30d|custom)$"),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
) -> Response:
    start, end = resolve_date_range(range, start_date, end_date)
    sessions = await fetch_sessions(start, end)
    csv_data = sessions_to_csv(sessions)
    return Response(
        content=csv_data,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="visiondine_analytics_{range}.csv"'},
    )


# ---------------------------------------------------------------------------
# Zones
# ---------------------------------------------------------------------------
@router.get("/zones")
async def get_zones(camera_id: Optional[str] = Query(default=None)) -> Dict[str, Any]:
    return {
        "zones": app_state.zone_mgr.list_zones(camera_id=camera_id),
        "note": "Initial polygon zones are calibrated for a fixed camera angle and scale proportionally to active frame resolution.",
    }


@router.post("/zones")
async def create_or_save_zone(payload: ZoneConfig) -> Dict[str, Any]:
    try:
        zone = app_state.zone_mgr.upsert_zone(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    app_state.occupancy_engine.sync_zones(app_state.zone_mgr.list_zones())
    await mongo_manager.upsert_table(zone)
    await app_state.broadcast_telemetry()
    return {"zone": zone, "zones": app_state.zone_mgr.list_zones()}


@router.put("/zones/{table_id}")
async def update_zone(table_id: str, payload: ZoneUpdateRequest) -> Dict[str, Any]:
    tid = table_id.strip().upper()
    existing = app_state.zone_mgr.get_zone(tid)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Zone for table {tid} not found.")

    merged = {**existing}
    for key, val in payload.model_dump(exclude_none=True).items():
        merged[key] = val

    try:
        zone = app_state.zone_mgr.upsert_zone(merged)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    app_state.occupancy_engine.sync_zones(app_state.zone_mgr.list_zones())
    await mongo_manager.upsert_table(zone)
    await app_state.broadcast_telemetry()
    return {"zone": zone, "zones": app_state.zone_mgr.list_zones()}


@router.delete("/zones/{table_id}")
async def delete_zone(table_id: str) -> Dict[str, Any]:
    tid = table_id.strip().upper()
    if not app_state.zone_mgr.delete_zone(tid):
        raise HTTPException(status_code=404, detail=f"Zone for table {tid} not found.")
    app_state.occupancy_engine.sync_zones(app_state.zone_mgr.list_zones())
    await mongo_manager.delete_table(tid)
    await app_state.broadcast_telemetry()
    return {"deleted": tid, "zones": app_state.zone_mgr.list_zones()}


@router.post("/zones/reload")
async def reload_zones() -> Dict[str, Any]:
    if mongo_manager.connected:
        records = await mongo_manager.get_tables()
        if records:
            app_state.zone_mgr.load_from_records(records)
        else:
            app_state.zone_mgr._load_default_file()
    else:
        app_state.zone_mgr._load_default_file()
    app_state.occupancy_engine.sync_zones(app_state.zone_mgr.list_zones())
    await app_state.broadcast_telemetry()
    return {"zones": app_state.zone_mgr.list_zones()}


@router.post("/zones/reset-defaults")
async def reset_default_zones() -> Dict[str, Any]:
    settings = get_settings()
    zones_file = settings.resolve_path(settings.config_dir) / "default_zones.json"
    if not zones_file.exists():
        raise HTTPException(status_code=404, detail="default_zones.json not found.")
    raw = json.loads(zones_file.read_text(encoding="utf-8"))
    zones = raw.get("zones", [])
    app_state.zone_mgr.load_from_records(zones)
    app_state.occupancy_engine.sync_zones(app_state.zone_mgr.list_zones())
    for z in app_state.zone_mgr.list_zones():
        await mongo_manager.upsert_table(z)
    await app_state.broadcast_telemetry()
    return {"zones": app_state.zone_mgr.list_zones()}


# ---------------------------------------------------------------------------
# Cameras & Video Processing
# ---------------------------------------------------------------------------
@router.get("/cameras")
async def list_cameras() -> Dict[str, Any]:
    db_cams = await mongo_manager.get_cameras(include_secrets=False)
    live = app_state.pipeline.get_status()
    if not db_cams:
        db_cams = [
            {
                "camera_id": live["camera_id"],
                "name": "Main Dining Overhead",
                "source_type": live["source_type"],
                "masked_url": live["source_label"],
                "webcam_index": 0,
                "status": live["status"],
                "resolution": live["resolution"],
                "fps": live["processing_fps"],
                "assigned_tables": [t["table_id"] for t in app_state.zone_mgr.list_zones(live["camera_id"])],
                "last_error": live["last_error"],
            }
        ]
    else:
        for cam in db_cams:
            if cam["camera_id"] == live["camera_id"]:
                cam["status"] = live["status"]
                cam["resolution"] = live["resolution"]
                cam["fps"] = live["processing_fps"]
                cam["last_error"] = live["last_error"]
    return {"cameras": db_cams}


@router.post("/cameras")
async def save_camera(payload: CameraCreateRequest) -> Dict[str, Any]:
    rtsp_val = payload.rtsp_url.strip() if payload.rtsp_url else ""
    doc = {
        "camera_id": payload.camera_id,
        "name": payload.name,
        "source_type": payload.source_type.value,
        "rtsp_url": rtsp_val,
        "masked_url": mask_rtsp_url(rtsp_val),
        "webcam_index": payload.webcam_index,
        "status": "disconnected",
        "resolution": payload.resolution,
        "fps": 0.0,
        "assigned_tables": [t.strip().upper() for t in payload.assigned_tables],
        "last_error": None,
    }
    await mongo_manager.upsert_camera(doc)
    public_doc = {k: v for k, v in doc.items() if k != "rtsp_url"}
    return {"camera": public_doc}


@router.delete("/cameras/{camera_id}")
async def delete_camera(camera_id: str) -> Dict[str, Any]:
    cid = camera_id.strip().upper()
    if cid == app_state.pipeline.camera_id and app_state.pipeline.status == "connected":
        app_state.pipeline.stop(finalize_sessions=True)
    deleted = await mongo_manager.delete_camera(cid)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Camera {cid} not found.")
    return {"deleted": cid}


@router.post("/cameras/{camera_id}/test")
async def test_camera_connection(camera_id: str) -> Dict[str, Any]:
    cid = camera_id.strip().upper()
    if not mongo_manager.connected or mongo_manager.db is None:
        raise HTTPException(status_code=503, detail="Database unavailable to look up camera configuration.")
    cam = await mongo_manager.db.cameras.find_one({"camera_id": cid})
    if not cam:
        raise HTTPException(status_code=404, detail=f"Camera {cid} not found.")

    src_type = cam.get("source_type", "rtsp")
    if src_type == "webcam":
        target: Any = int(cam.get("webcam_index", 0))
    else:
        target = cam.get("rtsp_url", "")
        if not target:
            return {"ok": False, "camera_id": cid, "error": "No RTSP URL configured for this camera."}

    def _probe() -> Dict[str, Any]:
        cap = cv2.VideoCapture(target)
        if not cap.isOpened():
            cap.release()
            return {"ok": False, "camera_id": cid, "error": "Unable to open video stream."}
        ok, frame = cap.read()
        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        cap.release()
        if not ok or frame is None:
            return {"ok": False, "camera_id": cid, "error": "Stream opened but failed to yield a frame."}
        return {"ok": True, "camera_id": cid, "resolution": f"{w}x{h}"}

    result = await asyncio.to_thread(_probe)
    await mongo_manager.db.cameras.update_one(
        {"camera_id": cid},
        {
            "$set": {
                "status": "connected" if result["ok"] else "error",
                "last_error": result.get("error"),
                "resolution": result.get("resolution", cam.get("resolution", "1280x720")),
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    return result


@router.post("/camera/start")
async def start_camera(payload: CameraStartRequest) -> Dict[str, Any]:
    cid = payload.camera_id.strip().upper()
    source_val = payload.source

    # If starting an RTSP camera without passing URL in body, look up stored URL server-side
    if payload.source_type == SourceType.RTSP and not source_val and mongo_manager.connected and mongo_manager.db is not None:
        cam_doc = await mongo_manager.db.cameras.find_one({"camera_id": cid})
        if cam_doc:
            source_val = cam_doc.get("rtsp_url")

    ok, msg = app_state.pipeline.start(
        camera_id=cid,
        source_type=payload.source_type,
        source=source_val,
        webcam_index=payload.webcam_index,
        loop_video=payload.loop_video,
    )
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    await app_state.broadcast_telemetry()
    return {"message": msg, "camera": app_state.pipeline.get_status()}


@router.post("/camera/stop")
async def stop_camera() -> Dict[str, Any]:
    app_state.pipeline.stop(finalize_sessions=True)
    await app_state.record_event(
        {
            "event_id": f"EVT-{uuid.uuid4().hex[:10].upper()}",
            "timestamp": datetime.now(timezone.utc),
            "category": "camera",
            "table_id": None,
            "camera_id": app_state.pipeline.camera_id,
            "description": f"Camera {app_state.pipeline.camera_id} stopped.",
            "metadata": {},
        }
    )
    await app_state.broadcast_telemetry()
    return {"message": "Camera stream stopped.", "camera": app_state.pipeline.get_status()}


@router.post("/camera/pause")
async def pause_camera() -> Dict[str, Any]:
    if not app_state.pipeline.pause():
        raise HTTPException(status_code=400, detail="No active stream to pause.")
    await app_state.broadcast_telemetry()
    return {"camera": app_state.pipeline.get_status()}


@router.post("/camera/resume")
async def resume_camera() -> Dict[str, Any]:
    if not app_state.pipeline.resume():
        raise HTTPException(status_code=400, detail="Stream is not paused.")
    await app_state.broadcast_telemetry()
    return {"camera": app_state.pipeline.get_status()}


@router.post("/camera/restart")
async def restart_camera() -> Dict[str, Any]:
    if not app_state.pipeline.restart():
        raise HTTPException(status_code=400, detail="No stream available to restart.")
    await app_state.broadcast_telemetry()
    return {"camera": app_state.pipeline.get_status()}


@router.get("/videos")
async def list_uploaded_videos() -> Dict[str, Any]:
    settings = get_settings()
    upload_dir = settings.resolve_path(settings.upload_dir)
    upload_dir.mkdir(parents=True, exist_ok=True)
    files = []
    for f in sorted(upload_dir.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
        if f.is_file() and f.suffix.lower() in {".mp4", ".avi", ".mov", ".mkv", ".webm"}:
            files.append(
                {
                    "filename": f.name,
                    "path": f"uploads/{f.name}",
                    "size_mb": round(f.stat().st_size / (1024 * 1024), 2),
                }
            )
    return {"videos": files}


@router.post("/video/upload")
async def upload_video(
    file: UploadFile = File(...),
    auto_start: bool = Query(default=True),
    camera_id: str = Query(default="CAM-01"),
) -> Dict[str, Any]:
    settings = get_settings()
    raw_bytes = await file.read()
    ok, err = validate_video_upload(
        filename=file.filename or "upload.mp4",
        content_type=file.content_type,
        size_bytes=len(raw_bytes),
        max_mb=settings.max_upload_size_mb,
    )
    if not ok:
        raise HTTPException(status_code=400, detail=err)

    safe_name = sanitize_filename(file.filename or "video.mp4")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    final_name = f"{stamp}_{safe_name}"
    upload_dir = settings.resolve_path(settings.upload_dir)
    upload_dir.mkdir(parents=True, exist_ok=True)
    target_path = upload_dir / final_name
    target_path.write_bytes(raw_bytes)

    # Probe basic metadata
    cap = cv2.VideoCapture(str(target_path))
    valid_video = cap.isOpened()
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    cap.release()

    if not valid_video:
        target_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="Uploaded file could not be decoded as a valid video stream.")

    rel_path = f"uploads/{final_name}"
    started = False
    if auto_start:
        started, _ = app_state.pipeline.start(
            camera_id=camera_id.strip().upper(),
            source_type=SourceType.VIDEO,
            source=str(target_path),
            loop_video=True,
        )

    await app_state.record_event(
        {
            "event_id": f"EVT-{uuid.uuid4().hex[:10].upper()}",
            "timestamp": datetime.now(timezone.utc),
            "category": "camera",
            "table_id": None,
            "camera_id": camera_id.strip().upper(),
            "description": f"Uploaded video '{safe_name}' ({width}x{height}).",
            "metadata": {"filename": final_name, "auto_started": started},
        }
    )
    await app_state.broadcast_telemetry()

    return {
        "filename": final_name,
        "path": rel_path,
        "resolution": f"{width}x{height}",
        "auto_started": started,
        "camera": app_state.pipeline.get_status(),
    }


@router.get("/video/snapshot")
async def video_snapshot(annotated: bool = Query(default=False)) -> Response:
    jpeg = app_state.pipeline.get_latest_jpeg(annotated=annotated)
    if jpeg is None:
        # Generate a clean 1280x720 dark calibration backdrop when no camera is active
        canvas = np.full((720, 1280, 3), (15, 17, 13), dtype=np.uint8)
        cv2.putText(
            canvas,
            "NO ACTIVE CCTV STREAM - CALIBRATING ON 1280x720 REFERENCE GRID",
            (210, 360),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.75,
            (163, 168, 127),
            2,
            cv2.LINE_AA,
        )
        _, buf = cv2.imencode(".jpg", canvas, [cv2.IMWRITE_JPEG_QUALITY, 85])
        jpeg = buf.tobytes()
    return Response(content=jpeg, media_type="image/jpeg")


@router.get("/video/stream")
async def video_stream(annotated: bool = Query(default=True)) -> StreamingResponse:
    async def frame_generator():
        while True:
            jpeg = app_state.pipeline.get_latest_jpeg(annotated=annotated)
            if jpeg is not None:
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n" + jpeg + b"\r\n"
                )
            await asyncio.sleep(0.04)

    return StreamingResponse(
        frame_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


# ---------------------------------------------------------------------------
# AI Model & System Settings
# ---------------------------------------------------------------------------
@router.get("/model/status")
async def model_status() -> Dict[str, Any]:
    return app_state.detector.get_status_dict()


@router.post("/model/load")
async def load_or_reload_model(payload: ModelLoadRequest) -> Dict[str, Any]:
    app_state.detector.update_params(
        confidence_threshold=payload.confidence_threshold,
        iou_threshold=payload.iou_threshold,
        tracker=payload.tracker,
        inference_fps=payload.inference_fps,
    )
    status = await asyncio.to_thread(
        app_state.detector.load_model,
        payload.model_path,
        payload.allow_fallback,
        payload.device,
    )
    await app_state.record_event(
        {
            "event_id": f"EVT-{uuid.uuid4().hex[:10].upper()}",
            "timestamp": datetime.now(timezone.utc),
            "category": "model",
            "table_id": None,
            "camera_id": "SYSTEM",
            "description": (
                f"Model reloaded: {status.active_model} ({status.device})."
                if status.is_loaded
                else f"Model reload failed: {status.load_error}"
            ),
            "metadata": {"is_fallback": status.is_fallback},
        }
    )
    await app_state.broadcast_telemetry()
    return app_state.detector.get_status_dict()


@router.get("/events")
async def list_events(limit: int = Query(default=50, ge=1, le=200)) -> Dict[str, Any]:
    return {"events": app_state.get_recent_events(limit=limit)}


@router.get("/settings")
async def get_runtime_settings() -> Dict[str, Any]:
    db_cfg = await mongo_manager.get_runtime_settings()
    model = app_state.detector.get_status_dict()
    return {
        "occupancy_confirm_seconds": app_state.occupancy_engine.confirm_seconds,
        "occupancy_release_seconds": app_state.occupancy_engine.release_seconds,
        "min_track_persistence_frames": app_state.tracker_mgr.min_persistence_frames,
        "confidence_threshold": model["confidence_threshold"],
        "iou_threshold": model["iou_threshold"],
        "inference_fps": model["inference_fps"],
        "tracker": model["tracker"],
        "retention_hours": (db_cfg or {}).get("retention_hours", get_settings().retention_hours),
        "show_confidence_overlay": app_state.pipeline.show_confidence,
        "show_track_ids": app_state.pipeline.show_track_ids,
        "privacy_mode": True,
    }


@router.put("/settings")
async def update_runtime_settings(payload: SystemSettingsUpdate) -> Dict[str, Any]:
    app_state.occupancy_engine.configure(
        confirm_seconds=payload.occupancy_confirm_seconds,
        release_seconds=payload.occupancy_release_seconds,
    )
    if payload.min_track_persistence_frames is not None:
        app_state.tracker_mgr.set_min_persistence(payload.min_track_persistence_frames)
    app_state.detector.update_params(
        confidence_threshold=payload.confidence_threshold,
        tracker=payload.tracker,
        inference_fps=payload.inference_fps,
    )
    if payload.show_confidence_overlay is not None:
        app_state.pipeline.show_confidence = payload.show_confidence_overlay
    if payload.show_track_ids is not None:
        app_state.pipeline.show_track_ids = payload.show_track_ids

    await mongo_manager.update_runtime_settings(payload.model_dump(exclude_none=True))
    await app_state.broadcast_telemetry()
    return await get_runtime_settings()
