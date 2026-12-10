"""Polygon table-zone management, scaling, validation, and foot-point spatial association."""

import json
import math
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

from app.config import get_settings


class ZoneManager:
    """Thread-safe manager for camera-angle-specific restaurant table polygon zones."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._zones: Dict[str, Dict[str, Any]] = {}
        self._load_default_file()

    def _default_file_path(self) -> Path:
        settings = get_settings()
        return settings.resolve_path(settings.config_dir) / "default_zones.json"

    def _load_default_file(self) -> None:
        path = self._default_file_path()
        if not path.exists():
            return
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            with self._lock:
                self._zones.clear()
                for z in raw.get("zones", []):
                    tid = z["table_id"].strip().upper()
                    self._zones[tid] = {
                        "table_id": tid,
                        "name": z.get("name", f"Table {tid}"),
                        "camera_id": z.get("camera_id", "CAM-01").strip().upper(),
                        "capacity": int(z.get("capacity", 4)),
                        "points": [[float(x), float(y)] for x, y in z["points"]],
                        "reference_width": int(z.get("reference_width", 1280)),
                        "reference_height": int(z.get("reference_height", 720)),
                        "enabled": bool(z.get("enabled", True)),
                    }
        except Exception:
            pass

    def load_from_records(self, records: List[Dict[str, Any]]) -> None:
        if not records:
            return
        with self._lock:
            self._zones.clear()
            for r in records:
                tid = r["table_id"].strip().upper()
                self._zones[tid] = {
                    "table_id": tid,
                    "name": r.get("name", f"Table {tid}"),
                    "camera_id": r.get("camera_id", "CAM-01").strip().upper(),
                    "capacity": int(r.get("capacity", 4)),
                    "points": [[float(x), float(y)] for x, y in r.get("points", [])],
                    "reference_width": int(r.get("reference_width", 1280)),
                    "reference_height": int(r.get("reference_height", 720)),
                    "enabled": bool(r.get("enabled", True)),
                }

    def list_zones(self, camera_id: Optional[str] = None) -> List[Dict[str, Any]]:
        with self._lock:
            items = list(self._zones.values())
            if camera_id:
                cid = camera_id.strip().upper()
                items = [z for z in items if z["camera_id"] == cid]
            return [dict(z) for z in sorted(items, key=lambda x: x["table_id"])]

    def get_zone(self, table_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            z = self._zones.get(table_id.strip().upper())
            return dict(z) if z else None

    @staticmethod
    def validate_polygon(points: List[List[float]]) -> Tuple[bool, str]:
        if len(points) < 3:
            return False, "Polygon must have at least 3 vertices."
        pts = np.array(points, dtype=np.float32)
        area = cv2.contourArea(pts)
        if area < 100.0:
            return False, "Polygon area is too small (minimum 100 sq px)."
        return True, ""

    def upsert_zone(self, zone: Dict[str, Any]) -> Dict[str, Any]:
        tid = zone["table_id"].strip().upper()
        pts = [[float(x), float(y)] for x, y in zone["points"]]
        ok, msg = self.validate_polygon(pts)
        if not ok:
            raise ValueError(msg)

        normalized = {
            "table_id": tid,
            "name": zone.get("name") or f"Table {tid}",
            "camera_id": (zone.get("camera_id") or "CAM-01").strip().upper(),
            "capacity": int(zone.get("capacity", 4)),
            "points": pts,
            "reference_width": int(zone.get("reference_width", 1280)),
            "reference_height": int(zone.get("reference_height", 720)),
            "enabled": bool(zone.get("enabled", True)),
        }
        with self._lock:
            self._zones[tid] = normalized
        return dict(normalized)

    def delete_zone(self, table_id: str) -> bool:
        with self._lock:
            return self._zones.pop(table_id.strip().upper(), None) is not None

    @staticmethod
    def scale_points(
        points: List[List[float]],
        ref_w: int,
        ref_h: int,
        target_w: int,
        target_h: int,
    ) -> np.ndarray:
        if ref_w <= 0 or ref_h <= 0:
            return np.array(points, dtype=np.int32)
        sx = target_w / float(ref_w)
        sy = target_h / float(ref_h)
        scaled = [[p[0] * sx, p[1] * sy] for p in points]
        return np.array(scaled, dtype=np.int32)

    def associate_detections(
        self,
        detections: List[Dict[str, Any]],
        frame_width: int,
        frame_height: int,
        camera_id: str = "CAM-01",
    ) -> Tuple[List[Dict[str, Any]], Dict[str, int]]:
        """
        Assign each detected person to at most one table zone using seated-diner
        body-bbox grid overlap + multi-anchor containment (foot-point, seat center, hips).
        Resolves overlapping polygons by highest overlap ratio, then nearest centroid.
        """
        zones = self.list_zones(camera_id=camera_id)
        scaled_polys: List[Tuple[str, np.ndarray, Tuple[float, float]]] = []
        counts: Dict[str, int] = {}

        for z in zones:
            tid = z["table_id"]
            counts[tid] = 0
            if not z.get("enabled", True) or len(z.get("points", [])) < 3:
                continue
            poly = self.scale_points(
                z["points"],
                z.get("reference_width", 1280),
                z.get("reference_height", 720),
                frame_width,
                frame_height,
            )
            centroid = (float(np.mean(poly[:, 0])), float(np.mean(poly[:, 1])))
            scaled_polys.append((tid, poly, centroid))

        associated_detections: List[Dict[str, Any]] = []
        for det in detections:
            x1, y1, x2, y2 = det["bbox"]
            bw = max(1.0, x2 - x1)
            bh = max(1.0, y2 - y1)
            fx, fy = det["foot_point"]

            # Sample a 4x4 grid over the lower 70% (torso-to-feet) of the person bounding box
            # so seated diners whose legs/feet extend below a polygon or frame still match cleanly.
            sample_pts: List[Tuple[float, float]] = []
            for gx in (0.2, 0.4, 0.6, 0.8):
                for gy in (0.38, 0.56, 0.74, 0.92):
                    sample_pts.append((x1 + gx * bw, y1 + gy * bh))
            seat_center = (fx, y1 + 0.62 * bh)

            candidates: List[Tuple[str, float, float]] = []
            for tid, poly, (cx, cy) in scaled_polys:
                hits = 0
                for px, py in sample_pts:
                    if cv2.pointPolygonTest(poly, (float(px), float(py)), False) >= 0:
                        hits += 1
                overlap_ratio = hits / float(len(sample_pts))
                seat_inside = cv2.pointPolygonTest(poly, (float(seat_center[0]), float(seat_center[1])), False) >= 0
                foot_inside = cv2.pointPolygonTest(poly, (float(fx), float(fy)), False) >= 0

                if overlap_ratio >= 0.25 or (seat_inside and overlap_ratio >= 0.12) or (foot_inside and overlap_ratio >= 0.12):
                    dist = math.hypot(seat_center[0] - cx, seat_center[1] - cy)
                    candidates.append((tid, overlap_ratio, dist))

            assigned_table: Optional[str] = None
            if candidates:
                candidates.sort(key=lambda item: (-item[1], item[2]))
                assigned_table = candidates[0][0]
                if det.get("is_confirmed_track", True):
                    counts[assigned_table] = counts.get(assigned_table, 0) + 1

            associated_detections.append({**det, "table_id": assigned_table})

        return associated_detections, counts
