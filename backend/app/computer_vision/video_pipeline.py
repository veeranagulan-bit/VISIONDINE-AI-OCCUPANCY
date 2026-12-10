"""Background CCTV / Webcam / MP4 video processing pipeline with OpenCV overlays."""

import asyncio
import logging
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Coroutine, Dict, List, Optional, Tuple

import cv2
import numpy as np

from app.computer_vision.occupancy_engine import OccupancyEngine
from app.config import PROJECT_ROOT
from app.detection.yolo_detector import YoloPersonDetector
from app.models.schemas import OccupancyStatus, SourceType
from app.tracking.tracker import TrackPersistenceManager
from app.utils.security import mask_rtsp_url
from app.zones.zone_manager import ZoneManager

logger = logging.getLogger("visiondine.pipeline")

# Design palette in BGR for OpenCV video overlays
BGR_AVAILABLE = (131, 203, 139)  # #8BCB83
BGR_OCCUPIED = (82, 91, 230)    # #E65B52
BGR_ACCENT = (163, 168, 127)    # #7FA8A3
BGR_CREAM = (200, 229, 240)     # #F0E5C8
BGR_DARK_BG = (13, 17, 15)      # #0F110D
BGR_WARNING = (106, 182, 230)   # #E6B66A


class VideoPipeline:
    """Runs frame capture, YOLO tracking, zone association, and overlay encoding in a worker thread."""

    def __init__(
        self,
        detector: YoloPersonDetector,
        tracker_mgr: TrackPersistenceManager,
        zone_mgr: ZoneManager,
        occupancy_engine: OccupancyEngine,
    ) -> None:
        self.detector = detector
        self.tracker_mgr = tracker_mgr
        self.zone_mgr = zone_mgr
        self.occupancy_engine = occupancy_engine

        self._lock = threading.RLock()
        self._thread: Optional[threading.Thread] = None
        self._infer_thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self._paused = False
        self._restart_requested = False
        self._pending_infer_frame: Optional[Tuple[np.ndarray, int, int]] = None
        self._infer_frame_seq: int = 0
        self._last_inferred_seq: int = -1

        # Camera / Stream State
        self.camera_id: str = "CAM-01"
        self.source_type: SourceType = SourceType.VIDEO
        self.source_target: Optional[str] = None
        self.webcam_index: int = 0
        self.loop_video: bool = True
        self.status: str = "disconnected"  # disconnected | connecting | connected | paused | error
        self.last_error: Optional[str] = None
        self.resolution: str = "0x0"
        self.frame_width: int = 1280
        self.frame_height: int = 720
        self.source_fps: float = 0.0
        self.processing_fps: float = 0.0
        self.frame_index: int = 0
        self.total_frames: int = 0
        self.reconnect_attempts: int = 0

        # Overlay preferences
        self.show_confidence: bool = True
        self.show_track_ids: bool = True

        # Latest encoded JPEG frames (raw and annotated)
        self._raw_jpeg: Optional[bytes] = None
        self._annotated_jpeg: Optional[bytes] = None
        self._latest_detections: List[Dict[str, Any]] = []
        self._last_person_event_ts: float = 0.0

        # Async event loop hook for broadcasting updates
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._on_tick_callback: Optional[Callable[[Dict[str, Any]], Coroutine[Any, Any, None]]] = None

    def bind_async_callback(
        self,
        loop: asyncio.AbstractEventLoop,
        callback: Callable[[Dict[str, Any]], Coroutine[Any, Any, None]],
    ) -> None:
        self._loop = loop
        self._on_tick_callback = callback

    def start(
        self,
        camera_id: str,
        source_type: SourceType,
        source: Optional[str] = None,
        webcam_index: int = 0,
        loop_video: bool = True,
    ) -> Tuple[bool, str]:
        self.stop(finalize_sessions=True)

        if source_type == SourceType.RTSP:
            if not source or not source.strip():
                return False, "RTSP URL is required for RTSP camera source."
            target: Any = source.strip()
        elif source_type == SourceType.WEBCAM:
            target = int(webcam_index)
        else:
            if not source or not source.strip():
                return False, "Video file path is required for uploaded video playback."
            p = Path(source)
            resolved = p if p.is_absolute() else PROJECT_ROOT / p
            if not resolved.exists():
                return False, f"Video file not found: {resolved.name}"
            target = str(resolved)

        with self._lock:
            self.camera_id = camera_id.strip().upper()
            self.source_type = source_type
            self.source_target = str(target)
            self.webcam_index = int(webcam_index)
            self.loop_video = loop_video
            self.status = "connecting"
            self.last_error = None
            self._paused = False
            self._restart_requested = False
            self.frame_index = 0
            self.total_frames = 0
            self.reconnect_attempts = 0
            self._latest_detections = []

        self.detector.reset_tracker()
        self.tracker_mgr.reset()

        self._stop_event.clear()
        self._pending_infer_frame = None
        self._infer_frame_seq = 0
        self._last_inferred_seq = -1
        self._thread = threading.Thread(
            target=self._run_loop,
            args=(target,),
            name=f"visiondine-cv-{self.camera_id}",
            daemon=True,
        )
        self._infer_thread = threading.Thread(
            target=self._inference_loop,
            name=f"visiondine-infer-{self.camera_id}",
            daemon=True,
        )
        self._thread.start()
        self._infer_thread.start()
        return True, "Stream worker started."

    def stop(self, finalize_sessions: bool = True) -> None:
        self._stop_event.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=5.0)
        if self._infer_thread is not None and self._infer_thread.is_alive():
            self._infer_thread.join(timeout=6.0)
        self._thread = None
        self._infer_thread = None
        self._pending_infer_frame = None

        with self._lock:
            self.status = "disconnected"
            self.processing_fps = 0.0
            self._paused = False
            self._latest_detections = []

        if finalize_sessions:
            sessions, events = self.occupancy_engine.force_release_all(self.camera_id)
            self._dispatch_tick(
                detections=[],
                completed_sessions=sessions,
                events=events,
                force_broadcast=True,
            )

    def pause(self) -> bool:
        with self._lock:
            if self.status in ("connected", "paused"):
                self._paused = True
                self.status = "paused"
                self._dispatch_tick(detections=self._latest_detections, completed_sessions=[], events=[], force_broadcast=True)
                return True
            return False

    def resume(self) -> bool:
        with self._lock:
            if self._paused and self._thread is not None and self._thread.is_alive():
                self._paused = False
                self.status = "connected"
                self._dispatch_tick(detections=self._latest_detections, completed_sessions=[], events=[], force_broadcast=True)
                return True
            return False

    def restart(self) -> bool:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                self._restart_requested = True
                self._paused = False
                self.status = "connected"
                return True
            if self.source_target is not None:
                ok, _ = self.start(
                    camera_id=self.camera_id,
                    source_type=self.source_type,
                    source=self.source_target,
                    webcam_index=self.webcam_index,
                    loop_video=self.loop_video,
                )
                return ok
            return False

    def get_latest_jpeg(self, annotated: bool = True) -> Optional[bytes]:
        with self._lock:
            if annotated and self._annotated_jpeg is not None:
                return self._annotated_jpeg
            return self._raw_jpeg

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            masked = mask_rtsp_url(self.source_target) if self.source_type == SourceType.RTSP else (
                f"webcam:{self.webcam_index}" if self.source_type == SourceType.WEBCAM else (
                    Path(self.source_target).name if self.source_target else ""
                )
            )
            return {
                "camera_id": self.camera_id,
                "source_type": self.source_type.value,
                "source_label": masked,
                "status": self.status,
                "paused": self._paused,
                "last_error": self.last_error,
                "resolution": self.resolution,
                "frame_width": self.frame_width,
                "frame_height": self.frame_height,
                "source_fps": round(self.source_fps, 1),
                "processing_fps": round(self.processing_fps, 1),
                "frame_index": self.frame_index,
                "total_frames": self.total_frames,
                "reconnect_attempts": self.reconnect_attempts,
                "active_detections": len(self._latest_detections),
            }

    def get_latest_detections(self) -> List[Dict[str, Any]]:
        with self._lock:
            return list(self._latest_detections)

    def _open_capture(self, target: Any) -> Optional[cv2.VideoCapture]:
        if isinstance(target, int):
            cap = cv2.VideoCapture(target, cv2.CAP_DSHOW)
            if not cap.isOpened():
                cap = cv2.VideoCapture(target)
        else:
            cap = cv2.VideoCapture(target)
        if not cap.isOpened():
            cap.release()
            return None
        return cap

    def _run_loop(self, target: Any) -> None:
        cap = self._open_capture(target)
        if cap is None:
            with self._lock:
                self.status = "error"
                self.last_error = (
                    "Unable to open camera or video stream. Verify URL, webcam index, or codec."
                )
            self._dispatch_tick(
                detections=[],
                completed_sessions=[],
                events=[
                    {
                        "event_id": f"EVT-{uuid.uuid4().hex[:10].upper()}",
                        "timestamp": datetime.now(timezone.utc),
                        "category": "camera",
                        "table_id": None,
                        "camera_id": self.camera_id,
                        "description": f"Camera {self.camera_id} connection failed.",
                        "metadata": {"error": self.last_error},
                    }
                ],
                force_broadcast=True,
            )
            return

        with self._lock:
            self.status = "connected"
            self.last_error = None
            w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 1280)
            h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 720)
            self.frame_width = max(1, w)
            self.frame_height = max(1, h)
            self.resolution = f"{self.frame_width}x{self.frame_height}"
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
            self.source_fps = fps if 1.0 <= fps <= 120.0 else 25.0
            self.total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)

        self._dispatch_tick(
            detections=[],
            completed_sessions=[],
            events=[
                {
                    "event_id": f"EVT-{uuid.uuid4().hex[:10].upper()}",
                    "timestamp": datetime.now(timezone.utc),
                    "category": "camera",
                    "table_id": None,
                    "camera_id": self.camera_id,
                    "description": f"Camera {self.camera_id} connected ({self.resolution}).",
                    "metadata": {"source_type": self.source_type.value},
                }
            ],
            force_broadcast=True,
        )

        last_broadcast_ts = 0.0
        fps_window_start = time.perf_counter()
        fps_frames = 0

        try:
            while not self._stop_event.is_set():
                if self._restart_requested:
                    with self._lock:
                        self._restart_requested = False
                        self.frame_index = 0
                    if self.source_type == SourceType.VIDEO:
                        cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                        self.detector.reset_tracker()
                        self.tracker_mgr.reset()

                if self._paused:
                    time.sleep(0.08)
                    continue

                # On uploaded video files, keep playback within 4 frames of the tracker
                # so ByteTrack never loses motion continuity across huge frame leaps.
                if self.source_type == SourceType.VIDEO and self.detector.status.is_loaded:
                    with self._lock:
                        ahead = self._infer_frame_seq - self._last_inferred_seq
                    if ahead >= 4:
                        time.sleep(0.03)
                        continue

                loop_start = time.perf_counter()
                ok, frame = cap.read()
                if not ok or frame is None:
                    if self.source_type == SourceType.VIDEO and self.loop_video:
                        cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                        self.frame_index = 0
                        continue
                    elif self.source_type == SourceType.RTSP:
                        with self._lock:
                            self.status = "connecting"
                            self.reconnect_attempts += 1
                            self.last_error = f"RTSP stream interrupted; reconnecting (#{self.reconnect_attempts})..."
                        cap.release()
                        time.sleep(1.5)
                        cap = self._open_capture(target)
                        if cap is not None:
                            with self._lock:
                                self.status = "connected"
                                self.last_error = None
                            continue
                        if self.reconnect_attempts >= 5:
                            with self._lock:
                                self.status = "error"
                                self.last_error = "RTSP stream disconnected after 5 reconnection attempts."
                            break
                        continue
                    else:
                        with self._lock:
                            self.status = "error"
                            self.last_error = "Stream ended or camera disconnected."
                        break

                h, w = frame.shape[:2]
                with self._lock:
                    self.frame_width = w
                    self.frame_height = h
                    self.resolution = f"{w}x{h}"
                    self.frame_index += 1
                    self._pending_infer_frame = (frame.copy(), w, h)
                    self._infer_frame_seq += 1
                    cached_detections = list(self._latest_detections)

                # Encode raw frame for clean Zone Editor backdrop
                ok_raw, raw_buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 82])
                if ok_raw:
                    with self._lock:
                        self._raw_jpeg = raw_buf.tobytes()

                # Draw real polygon zones, live timers, person bboxes, and track IDs onto processed frame
                annotated = self._draw_overlays(frame.copy(), cached_detections)
                ok_ann, ann_buf = cv2.imencode(".jpg", annotated, [cv2.IMWRITE_JPEG_QUALITY, 82])
                if ok_ann:
                    with self._lock:
                        self._annotated_jpeg = ann_buf.tobytes()

                fps_frames += 1
                fps_elapsed = time.perf_counter() - fps_window_start
                if fps_elapsed >= 1.0:
                    with self._lock:
                        self.processing_fps = fps_frames / fps_elapsed
                    fps_window_start = time.perf_counter()
                    fps_frames = 0

                now_perf = time.perf_counter()
                if (now_perf - last_broadcast_ts) >= 0.45:
                    if self._stop_event.is_set():
                        break
                    last_broadcast_ts = now_perf
                    self._dispatch_tick(
                        detections=cached_detections,
                        completed_sessions=[],
                        events=[],
                        force_broadcast=False,
                    )

                # Pace video playback smoothly (15-24 fps) without blocking on inference
                target_stream_fps = min(24.0, max(12.0, self.source_fps))
                frame_budget = 1.0 / target_stream_fps
                spent = time.perf_counter() - loop_start
                if spent < frame_budget:
                    time.sleep(frame_budget - spent)
        finally:
            cap.release()
            with self._lock:
                if self.status != "error":
                    self.status = "disconnected"
                self.processing_fps = 0.0

    def _inference_loop(self) -> None:
        """Runs YOLO detection + tracking asynchronously so video streaming stays smooth."""
        last_seq = -1
        last_infer_ts = 0.0

        while not self._stop_event.is_set():
            if self._paused or not self.detector.status.is_loaded:
                time.sleep(0.08)
                continue

            target_inf_fps = max(1, self.detector.status.inference_fps)
            inf_interval = 1.0 / float(target_inf_fps)
            now_perf = time.perf_counter()
            if (now_perf - last_infer_ts) < inf_interval:
                time.sleep(0.03)
                continue

            with self._lock:
                seq = self._infer_frame_seq
                item = self._pending_infer_frame

            if item is None or seq == last_seq:
                time.sleep(0.03)
                continue

            last_seq = seq
            last_infer_ts = now_perf
            frame, w, h = item

            raw_dets = self.detector.track_people(frame)
            if self._stop_event.is_set():
                break

            tracked = self.tracker_mgr.update(raw_dets)
            associated, table_counts = self.zone_mgr.associate_detections(
                tracked, w, h, camera_id=self.camera_id
            )
            completed_sessions, occ_events = self.occupancy_engine.update(
                table_counts, camera_id=self.camera_id
            )
            events = list(occ_events)

            if associated and (time.monotonic() - self._last_person_event_ts) > 12.0:
                self._last_person_event_ts = time.monotonic()
                events.append(
                    {
                        "event_id": f"EVT-{uuid.uuid4().hex[:10].upper()}",
                        "timestamp": datetime.now(timezone.utc),
                        "category": "detection",
                        "table_id": associated[0].get("table_id"),
                        "camera_id": self.camera_id,
                        "description": f"Person detected ({len(associated)} active track{'s' if len(associated) != 1 else ''}).",
                        "metadata": {"count": len(associated)},
                    }
                )

            if self._stop_event.is_set():
                break

            with self._lock:
                self._latest_detections = associated
                self._last_inferred_seq = seq

            self._dispatch_tick(
                detections=associated,
                completed_sessions=completed_sessions,
                events=events,
                force_broadcast=bool(completed_sessions or events),
            )

    def _draw_overlays(self, frame: np.ndarray, detections: List[Dict[str, Any]]) -> np.ndarray:
        h, w = frame.shape[:2]
        tables = {t["table_id"]: t for t in self.occupancy_engine.get_snapshot()}
        zones = self.zone_mgr.list_zones(camera_id=self.camera_id)

        overlay = frame.copy()
        for z in zones:
            if not z.get("enabled", True) or len(z.get("points", [])) < 3:
                continue
            tid = z["table_id"]
            t_state = tables.get(tid, {})
            is_occupied = t_state.get("status") == OccupancyStatus.OCCUPIED.value
            color = BGR_OCCUPIED if is_occupied else BGR_AVAILABLE

            poly = self.zone_mgr.scale_points(
                z["points"],
                z.get("reference_width", 1280),
                z.get("reference_height", 720),
                w,
                h,
            )
            cv2.fillPoly(overlay, [poly], color)

        # Blend translucent polygon fills
        cv2.addWeighted(overlay, 0.22, frame, 0.78, 0, frame)

        # Draw crisp borders and table timer badges
        for z in zones:
            if not z.get("enabled", True) or len(z.get("points", [])) < 3:
                continue
            tid = z["table_id"]
            t_state = tables.get(tid, {})
            is_occupied = t_state.get("status") == OccupancyStatus.OCCUPIED.value
            color = BGR_OCCUPIED if is_occupied else BGR_AVAILABLE

            poly = self.zone_mgr.scale_points(
                z["points"],
                z.get("reference_width", 1280),
                z.get("reference_height", 720),
                w,
                h,
            )
            cv2.polylines(frame, [poly], isClosed=True, color=color, thickness=2, lineType=cv2.LINE_AA)

            cx = int(np.mean(poly[:, 0]))
            cy = int(np.min(poly[:, 1])) + 26
            cy = max(24, min(h - 14, cy))

            if is_occupied:
                dur = int(t_state.get("duration_seconds", 0))
                mins, secs = divmod(dur, 60)
                label = f"{tid} | {mins:02d}:{secs:02d}"
            else:
                label = f"{tid} | FREE"

            (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
            bx1 = max(4, cx - tw // 2 - 10)
            by1 = max(4, cy - th - 8)
            bx2 = min(w - 4, cx + tw // 2 + 10)
            by2 = min(h - 4, cy + 6)
            cv2.rectangle(frame, (bx1, by1), (bx2, by2), BGR_DARK_BG, -1)
            cv2.rectangle(frame, (bx1, by1), (bx2, by2), color, 1)
            cv2.putText(
                frame,
                label,
                (bx1 + 9, by2 - 6),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.55,
                BGR_CREAM,
                2,
                cv2.LINE_AA,
            )

        # Draw tracked person bounding boxes, foot-points, and tracking IDs
        for det in detections:
            x1, y1, x2, y2 = [int(v) for v in det["bbox"]]
            fx, fy = [int(v) for v in det["foot_point"]]
            tid = det.get("track_id", -1)
            conf = det.get("confidence", 0.0)
            table_id = det.get("table_id")
            box_color = BGR_OCCUPIED if table_id else BGR_ACCENT

            cv2.rectangle(frame, (x1, y1), (x2, y2), box_color, 2, lineType=cv2.LINE_AA)
            cv2.circle(frame, (fx, fy), 4, BGR_WARNING if table_id else BGR_CREAM, -1, lineType=cv2.LINE_AA)

            parts = []
            if self.show_track_ids and tid >= 0:
                parts.append(f"ID:{tid}")
            elif self.show_track_ids:
                parts.append("PERSON")
            if self.show_confidence:
                parts.append(f"{int(conf * 100)}%")
            if table_id:
                parts.append(table_id)

            if parts:
                tag = " ".join(parts)
                (tw, th), _ = cv2.getTextSize(tag, cv2.FONT_HERSHEY_SIMPLEX, 0.48, 1)
                ty1 = max(0, y1 - th - 10)
                cv2.rectangle(frame, (x1, ty1), (min(w - 1, x1 + tw + 10), y1), BGR_DARK_BG, -1)
                cv2.rectangle(frame, (x1, ty1), (min(w - 1, x1 + tw + 10), y1), box_color, 1)
                cv2.putText(
                    frame,
                    tag,
                    (x1 + 5, max(12, y1 - 5)),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.48,
                    BGR_CREAM,
                    1,
                    cv2.LINE_AA,
                )

        return frame

    def _dispatch_tick(
        self,
        detections: List[Dict[str, Any]],
        completed_sessions: List[Dict[str, Any]],
        events: List[Dict[str, Any]],
        force_broadcast: bool = False,
    ) -> None:
        if self._loop is None or self._on_tick_callback is None:
            return
        payload = {
            "detections": detections,
            "completed_sessions": completed_sessions,
            "events": events,
            "force_broadcast": force_broadcast,
        }
        try:
            asyncio.run_coroutine_threadsafe(self._on_tick_callback(payload), self._loop)
        except RuntimeError:
            pass
