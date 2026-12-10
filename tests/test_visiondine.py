"""Comprehensive end-to-end tests for VisionDine AI (YOLO26x, tracking, zones, timers, APIs, WebSocket)."""

import os
import sys
import time
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.computer_vision.occupancy_engine import OccupancyEngine
from app.main import app
from app.tracking.tracker import TrackPersistenceManager
from app.utils.security import mask_rtsp_url, sanitize_filename, validate_video_upload
from app.zones.zone_manager import ZoneManager


def _create_real_person_cctv_video(output_path: Path) -> Path:
    """
    Create a 1280x720 MP4 test video using a real person photograph from Ultralytics assets
    placed inside table zones T01 and T03 so YOLO26x runs real inference and tracking.
    """
    import ultralytics

    assets_dir = Path(ultralytics.__file__).resolve().parent / "assets"
    sample_img_path = assets_dir / "bus.jpg"
    assert sample_img_path.exists(), f"Sample image missing: {sample_img_path}"

    src = cv2.imread(str(sample_img_path))
    assert src is not None
    # Resize bus.jpg (which contains multiple full-body standing people) to fit cleanly into T01/T03 regions
    person_scene = cv2.resize(src, (420, 320))

    output_path.parent.mkdir(parents=True, exist_ok=True)
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(output_path), fourcc, 10.0, (1280, 720))
    assert writer.isOpened(), "Failed to open VideoWriter"

    for frame_idx in range(30):
        canvas = np.full((720, 1280, 3), (24, 28, 22), dtype=np.uint8)
        # Subtle motion across frames so tracker updates smoothly
        dx = int(2 * np.sin(frame_idx * 0.25))
        # Place people scene overlapping T01 ([75..380, 110..330]) and T03 ([895..1205, 110..330])
        canvas[70:390, (70 + dx):(490 + dx)] = person_scene
        canvas[70:390, (820 - dx):(1240 - dx)] = person_scene
        writer.write(canvas)

    writer.release()
    return output_path


def test_security_helpers():
    masked = mask_rtsp_url("rtsp://admin:SuperSecret123@192.168.1.50:554/h264")
    assert "SuperSecret123" not in masked
    assert "admin" not in masked
    assert "***:***@" in masked

    assert sanitize_filename("../../etc/passwd.mp4") == "passwd.mp4"
    ok, _ = validate_video_upload("dining.mp4", "video/mp4", 1024 * 1024, 250)
    assert ok
    ok_bad, msg = validate_video_upload("malware.exe", "application/octet-stream", 1000, 250)
    assert not ok_bad and "Unsupported" in msg


def test_zone_association_and_scaling():
    zm = ZoneManager()
    zones = zm.list_zones()
    assert len(zones) == 6
    assert [z["table_id"] for z in zones] == ["T01", "T02", "T03", "T04", "T05", "T06"]

    # T01 in default_zones.json is roughly x:[120..405], y:[175..395] at 1280x720
    # At 640x360 (half scale), T01 is x:[60..202], y:[87..197]
    dets = [
        {
            "track_id": 1,
            "bbox": [95.0, 95.0, 145.0, 185.0],
            "foot_point": [120.0, 185.0],
            "confidence": 0.88,
            "is_confirmed_track": True,
        },
        {
            "track_id": 2,
            "bbox": [5.0, 5.0, 20.0, 40.0],
            "foot_point": [12.0, 40.0],
            "confidence": 0.77,
            "is_confirmed_track": True,
        },
    ]
    associated, counts = zm.associate_detections(dets, 640, 360, camera_id="CAM-01")
    assert associated[0]["table_id"] == "T01"
    assert associated[1]["table_id"] is None
    assert counts["T01"] == 1
    assert counts["T02"] == 0


def test_occupancy_state_machine_and_timers():
    zm = ZoneManager()
    engine = OccupancyEngine()
    engine.sync_zones(zm.list_zones())
    engine.configure(confirm_seconds=0.1, release_seconds=0.15)

    # First tick initiates confirmation
    sessions, events = engine.update({"T03": 2}, camera_id="CAM-01")
    assert sessions == []
    assert events == []

    time.sleep(0.15)
    sessions, events = engine.update({"T03": 2}, camera_id="CAM-01")
    assert len(events) == 1
    assert "T03 became occupied" in events[0]["description"]

    snap = {t["table_id"]: t for t in engine.get_snapshot()}
    assert snap["T03"]["status"] == "OCCUPIED"
    assert snap["T01"]["status"] == "FREE"
    assert snap["T03"]["occupancy_start_time"] is not None

    # Release requires sustained absence
    engine.update({"T03": 0}, camera_id="CAM-01")
    time.sleep(0.2)
    sessions, events = engine.update({"T03": 0}, camera_id="CAM-01")
    assert len(sessions) == 1
    assert sessions[0]["table_id"] == "T03"
    assert sessions[0]["person_count"] == 2
    assert sessions[0]["duration_seconds"] > 0
    assert len(events) == 1
    assert "T03 became free" in events[0]["description"]


def test_end_to_end_api_yolo26x_video_and_websocket(tmp_path: Path):
    test_video = _create_real_person_cctv_video(tmp_path / "cctv_sample.mp4")

    with TestClient(app) as client:
        # 1. Health & Model Load check (wait briefly for async YOLO26x load)
        model_ready = False
        model_info = {}
        for _ in range(90):
            r = client.get("/api/model/status")
            assert r.status_code == 200
            model_info = r.json()
            if not model_info["is_loading"]:
                model_ready = model_info["is_loaded"]
                break
            time.sleep(0.5)

        assert model_ready, f"YOLO model failed to load: {model_info}"
        assert "yolo26x" in (model_info.get("active_model") or "").lower(), (
            f"Expected yolo26x.pt to be active, got: {model_info}"
        )

        health = client.get("/api/health").json()
        assert health["services"]["backend"]["ready"] is True
        assert health["services"]["ai_model"]["ready"] is True
        assert health["services"]["database"]["ready"] is True

        # 2. Zones & Tables CRUD
        zones_resp = client.get("/api/zones").json()
        assert len(zones_resp["zones"]) >= 6

        # 3. Camera CRUD & Credential Masking
        cam_save = client.post(
            "/api/cameras",
            json={
                "camera_id": "CAM-TEST",
                "name": "Patio Overhead",
                "source_type": "rtsp",
                "rtsp_url": "rtsp://operator:TopSecret99@10.0.0.5:554/stream",
                "assigned_tables": ["T01"],
            },
        )
        assert cam_save.status_code == 200
        cam_json = cam_save.json()["camera"]
        assert "TopSecret99" not in str(cam_json)
        assert "***:***@" in cam_json["masked_url"]
        assert client.delete("/api/cameras/CAM-TEST").status_code == 200

        # 4. Upload real MP4 CCTV test video & run YOLO26x person detection + tracking
        with open(test_video, "rb") as f:
            up_resp = client.post(
                "/api/video/upload?auto_start=true&camera_id=CAM-01",
                files={"file": ("cctv_sample.mp4", f, "video/mp4")},
            )
        assert up_resp.status_code == 200
        uploaded_name = up_resp.json()["filename"]
        assert up_resp.json()["auto_started"] is True

        # Lower confirmation threshold via settings API for deterministic fast verification
        s_resp = client.put(
            "/api/settings",
            json={
                "occupancy_confirm_seconds": 0.2,
                "occupancy_release_seconds": 1.0,
                "min_track_persistence_frames": 1,
                "inference_fps": 10,
            },
        )
        assert s_resp.status_code == 200

        # Wait up to 20s for YOLO26x to detect people & confirm occupancy on at least one table
        detected_people = 0
        occupied_confirmed = False
        for _ in range(40):
            cur = client.get("/api/occupancy/current").json()
            if cur["detections"]:
                detected_people = len(cur["detections"])
            if cur["stats"]["occupied_tables"] > 0:
                occupied_confirmed = True
                break
            time.sleep(0.5)

        assert detected_people > 0, "YOLO26x did not detect people in the real-person test video!"
        assert occupied_confirmed, "No table transitioned to OCCUPIED from real YOLO26x detections!"

        # 5. Verify WebSocket live telemetry payload
        with client.websocket_connect("/ws/live") as ws:
            packet = ws.receive_json()
            assert packet["type"] == "telemetry"
            assert "server_time" in packet
            assert packet["stats"]["total_tables"] >= 6
            assert packet["model"]["is_loaded"] is True
            assert packet["database_connected"] is True

        # 6. Snapshot & Stop Camera (finalizes active occupancy session into MongoDB)
        snap_resp = client.get("/api/video/snapshot?annotated=true")
        assert snap_resp.status_code == 200
        assert snap_resp.headers["content-type"] == "image/jpeg"

        stop_resp = client.post("/api/camera/stop")
        assert stop_resp.status_code == 200
        assert stop_resp.json()["camera"]["status"] == "disconnected"

        # 7. Verify completed session is stored in MongoDB and reflected in Analytics & History CSV
        time.sleep(0.3)
        hist_resp = client.get("/api/occupancy/history")
        assert hist_resp.status_code == 200
        hist_json = hist_resp.json()
        assert hist_json["database_connected"] is True
        assert hist_json["total"] >= 1

        analytics_resp = client.get("/api/analytics?range=today")
        assert analytics_resp.status_code == 200
        a_json = analytics_resp.json()
        assert a_json["summary"]["total_sessions"] >= 1

        csv_resp = client.get("/api/analytics/export?range=today")
        assert csv_resp.status_code == 200
        assert "session_id,table_id,start_time" in csv_resp.text

        # Restore default settings & clean up temporary uploaded test file
        client.put(
            "/api/settings",
            json={
                "occupancy_confirm_seconds": 2.0,
                "occupancy_release_seconds": 4.0,
                "min_track_persistence_frames": 3,
            },
        )
        uploaded_file = ROOT / "uploads" / uploaded_name
        if uploaded_file.exists():
            uploaded_file.unlink()
