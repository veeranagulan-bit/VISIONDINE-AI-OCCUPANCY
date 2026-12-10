"""YOLO26x person detector with explicit compatibility verification and documented fallback."""

import logging
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np

from app.config import PROJECT_ROOT, get_settings

logger = logging.getLogger("visiondine.detection")


@dataclass
class ModelStatus:
    requested_model: str = "yolo26x.pt"
    active_model: Optional[str] = None
    is_loaded: bool = False
    is_loading: bool = False
    is_fallback: bool = False
    load_error: Optional[str] = None
    fallback_reason: Optional[str] = None
    device: str = "cpu"
    hardware_name: str = "CPU"
    cuda_available: bool = False
    vram_total_mb: Optional[int] = None
    confidence_threshold: float = 0.40
    iou_threshold: float = 0.50
    tracker: str = "botsort.yaml"
    inference_fps: int = 10
    last_inference_ms: float = 0.0
    total_detections: int = 0
    loaded_at: Optional[float] = None
    ultralytics_version: Optional[str] = None


class YoloPersonDetector:
    """Thread-safe Ultralytics YOLO person detector & tracker wrapper."""

    PERSON_CLASS_ID = 0

    def __init__(self) -> None:
        settings = get_settings()
        self._lock = threading.RLock()
        self._status_lock = threading.RLock()
        self._model: Any = None
        self.status = ModelStatus(
            requested_model=settings.yolo_model_path,
            confidence_threshold=settings.yolo_confidence_threshold,
            iou_threshold=settings.yolo_iou_threshold,
            tracker=settings.yolo_tracker,
            inference_fps=settings.yolo_inference_fps,
        )
        self._detect_hardware()

    def _detect_hardware(self) -> None:
        try:
            import torch
            import ultralytics

            self.status.ultralytics_version = getattr(ultralytics, "__version__", "unknown")
            cuda_ok = torch.cuda.is_available()
            self.status.cuda_available = cuda_ok
            if cuda_ok:
                self.status.device = "cuda:0"
                self.status.hardware_name = torch.cuda.get_device_name(0)
                props = torch.cuda.get_device_properties(0)
                self.status.vram_total_mb = int(props.total_memory / (1024 * 1024))
            else:
                self.status.device = "cpu"
                self.status.hardware_name = "CPU"
        except Exception as exc:
            self.status.device = "cpu"
            self.status.hardware_name = f"CPU (probe error: {exc})"

    def _resolve_device(self, requested_device: str) -> str:
        if requested_device and requested_device != "auto":
            return requested_device
        return "cuda:0" if self.status.cuda_available else "cpu"

    def _candidate_model_ref(self, model_path: str) -> str:
        p = Path(model_path)
        resolved = p if p.is_absolute() else PROJECT_ROOT / p
        if resolved.exists():
            return str(resolved)
        # If models/yolo26x.pt doesn't exist locally yet, pass basename (e.g. 'yolo26x.pt')
        # so Ultralytics attempts hub resolution/download into models dir or cache.
        return p.name

    def load_model(
        self,
        model_path: Optional[str] = None,
        allow_fallback: Optional[bool] = None,
        device: Optional[str] = None,
    ) -> ModelStatus:
        settings = get_settings()
        target_path = model_path or settings.yolo_model_path
        fallback_allowed = settings.yolo_allow_fallback if allow_fallback is None else allow_fallback
        target_device = self._resolve_device(device or settings.yolo_device)

        with self._lock:
            self.status.is_loading = True
            self.status.requested_model = target_path
            self.status.load_error = None
            self.status.fallback_reason = None
            self.status.is_fallback = False

            try:
                from ultralytics import YOLO
            except Exception as exc:
                self.status.is_loaded = False
                self.status.is_loading = False
                self.status.active_model = None
                self.status.load_error = f"Ultralytics import failed: {exc}"
                logger.error(self.status.load_error)
                return self.status

            primary_ref = self._candidate_model_ref(target_path)
            try:
                logger.info("Loading primary YOLO model '%s' on %s...", primary_ref, target_device)
                model = YOLO(primary_ref)
                # Verify model weights & device compatibility with a tiny warmup tensor
                dummy = np.zeros((320, 320, 3), dtype=np.uint8)
                model.predict(dummy, classes=[self.PERSON_CLASS_ID], device=target_device, verbose=False)
                self._model = model
                self.status.active_model = Path(primary_ref).name
                self.status.is_loaded = True
                self.status.is_fallback = False
                self.status.device = target_device
                self.status.loaded_at = time.time()
                self.status.is_loading = False
                logger.info("Primary model '%s' loaded successfully.", self.status.active_model)
                return self.status
            except Exception as primary_exc:
                primary_err = f"Failed to load requested model '{target_path}': {primary_exc}"
                logger.warning(primary_err)
                self.status.load_error = primary_err
                self._model = None
                self.status.is_loaded = False
                self.status.active_model = None

                if not fallback_allowed:
                    self.status.is_loading = False
                    return self.status

                # Explicit documented fallback (never disguises itself as YOLO26x)
                fallback_candidates = [
                    self._candidate_model_ref(settings.yolo_fallback_model_path),
                    "yolo11n.pt",
                    "yolov8n.pt",
                ]
                seen = set()
                for fb_ref in fallback_candidates:
                    if fb_ref in seen or fb_ref == primary_ref:
                        continue
                    seen.add(fb_ref)
                    try:
                        logger.info("Attempting documented fallback model '%s' on %s...", fb_ref, target_device)
                        fb_model = YOLO(fb_ref)
                        dummy = np.zeros((320, 320, 3), dtype=np.uint8)
                        fb_model.predict(dummy, classes=[self.PERSON_CLASS_ID], device=target_device, verbose=False)
                        self._model = fb_model
                        self.status.active_model = f"{Path(fb_ref).name} (fallback)"
                        self.status.is_loaded = True
                        self.status.is_fallback = True
                        self.status.fallback_reason = primary_err
                        self.status.device = target_device
                        self.status.loaded_at = time.time()
                        self.status.is_loading = False
                        logger.info("Loaded fallback model '%s'.", self.status.active_model)
                        return self.status
                    except Exception as fb_exc:
                        logger.warning("Fallback '%s' failed: %s", fb_ref, fb_exc)
                        self.status.load_error = f"{primary_err} | Fallback '{fb_ref}' failed: {fb_exc}"

            self.status.is_loading = False
            return self.status

    def update_params(
        self,
        confidence_threshold: Optional[float] = None,
        iou_threshold: Optional[float] = None,
        tracker: Optional[str] = None,
        inference_fps: Optional[int] = None,
    ) -> ModelStatus:
        with self._status_lock:
            if confidence_threshold is not None:
                self.status.confidence_threshold = float(confidence_threshold)
            if iou_threshold is not None:
                self.status.iou_threshold = float(iou_threshold)
            if tracker is not None:
                self.status.tracker = tracker
            if inference_fps is not None:
                self.status.inference_fps = int(inference_fps)
            return self.status

    def reset_tracker(self) -> None:
        with self._lock:
            if self._model is not None and hasattr(self._model, "predictor") and self._model.predictor is not None:
                if hasattr(self._model.predictor, "trackers"):
                    self._model.predictor.trackers = []

    def _resolve_tracker_cfg(self, tracker_name: str) -> str:
        if tracker_name == "bytetrack.yaml":
            custom = PROJECT_ROOT / "config" / "visiondine_bytetrack.yaml"
            if custom.exists():
                return str(custom)
        return tracker_name

    def track_people(self, frame: np.ndarray) -> List[Dict[str, Any]]:
        """Run person-only detection and multi-object tracking on a BGR frame."""
        with self._lock:
            if self._model is None or not self.status.is_loaded:
                return []

            t0 = time.perf_counter()
            imgsz = 640
            tracker_cfg = self._resolve_tracker_cfg(self.status.tracker)
            try:
                results = self._model.track(
                    frame,
                    persist=True,
                    tracker=tracker_cfg,
                    classes=[self.PERSON_CLASS_ID],
                    conf=self.status.confidence_threshold,
                    iou=self.status.iou_threshold,
                    imgsz=imgsz,
                    device=self.status.device,
                    verbose=False,
                )
            except Exception as exc:
                # Fallback to predict if tracker config encounters an edge error, assigning synthetic negative IDs
                logger.warning("Tracker step failed (%s), retrying plain person detection.", exc)
                try:
                    results = self._model.predict(
                        frame,
                        classes=[self.PERSON_CLASS_ID],
                        conf=self.status.confidence_threshold,
                        iou=self.status.iou_threshold,
                        device=self.status.device,
                        verbose=False,
                    )
                except Exception as inner_exc:
                    logger.error("Inference error: %s", inner_exc)
                    return []

            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            self.status.last_inference_ms = round(elapsed_ms, 2)

            detections: List[Dict[str, Any]] = []
            if not results:
                return detections

            boxes = results[0].boxes
            if boxes is None or len(boxes) == 0:
                return detections

            xyxy_list = boxes.xyxy.cpu().numpy()
            conf_list = boxes.conf.cpu().numpy()
            id_list = boxes.id.cpu().numpy() if boxes.id is not None else None

            for idx, (box, conf) in enumerate(zip(xyxy_list, conf_list)):
                x1, y1, x2, y2 = [float(v) for v in box]
                track_id = int(id_list[idx]) if id_list is not None else -(idx + 1)
                fx = (x1 + x2) / 2.0
                fy = y2
                detections.append(
                    {
                        "track_id": track_id,
                        "bbox": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)],
                        "foot_point": [round(fx, 1), round(fy, 1)],
                        "confidence": round(float(conf), 3),
                    }
                )

            self.status.total_detections += len(detections)
            return detections

    def get_status_dict(self) -> Dict[str, Any]:
        with self._status_lock:
            return {
                "requested_model": self.status.requested_model,
                "active_model": self.status.active_model,
                "is_loaded": self.status.is_loaded,
                "is_loading": self.status.is_loading,
                "is_fallback": self.status.is_fallback,
                "load_error": self.status.load_error,
                "fallback_reason": self.status.fallback_reason,
                "device": self.status.device,
                "hardware_name": self.status.hardware_name,
                "cuda_available": self.status.cuda_available,
                "vram_total_mb": self.status.vram_total_mb,
                "confidence_threshold": self.status.confidence_threshold,
                "iou_threshold": self.status.iou_threshold,
                "tracker": self.status.tracker,
                "inference_fps": self.status.inference_fps,
                "last_inference_ms": self.status.last_inference_ms,
                "total_detections": self.status.total_detections,
                "ultralytics_version": self.status.ultralytics_version,
                "privacy_notice": "Person class only (COCO class 0). Facial recognition is disabled.",
            }
