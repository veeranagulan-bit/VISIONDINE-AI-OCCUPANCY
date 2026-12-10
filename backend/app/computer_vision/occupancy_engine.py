"""Reliable server-authoritative occupancy state machine and independent table timers."""

import threading
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.config import get_settings
from app.models.schemas import OccupancyStatus


@dataclass
class TableRuntime:
    table_id: str
    name: str
    camera_id: str
    capacity: int = 4
    status: OccupancyStatus = OccupancyStatus.FREE
    person_count: int = 0
    peak_person_count: int = 0
    occupancy_start_time: Optional[datetime] = None
    occupancy_end_time: Optional[datetime] = None
    current_session_id: Optional[str] = None
    last_session_duration: Optional[float] = None
    last_session_end_time: Optional[datetime] = None
    pending_occupy_since: Optional[datetime] = None
    pending_release_since: Optional[datetime] = None
    pending_state: Optional[str] = None
    pending_progress: float = 0.0
    zone_points: List[List[float]] = field(default_factory=list)
    reference_width: int = 1280
    reference_height: int = 720


class OccupancyEngine:
    """Manages independent table occupancy transitions and session completion."""

    def __init__(self) -> None:
        settings = get_settings()
        self._lock = threading.RLock()
        self.confirm_seconds: float = settings.occupancy_confirm_seconds
        self.release_seconds: float = settings.occupancy_release_seconds
        self._tables: Dict[str, TableRuntime] = {}

    def configure(
        self,
        confirm_seconds: Optional[float] = None,
        release_seconds: Optional[float] = None,
    ) -> None:
        with self._lock:
            if confirm_seconds is not None:
                self.confirm_seconds = max(0.0, float(confirm_seconds))
            if release_seconds is not None:
                self.release_seconds = max(0.0, float(release_seconds))

    def sync_zones(self, zones: List[Dict[str, Any]]) -> None:
        with self._lock:
            active_ids = set()
            for z in zones:
                tid = z["table_id"].strip().upper()
                active_ids.add(tid)
                existing = self._tables.get(tid)
                if existing is None:
                    self._tables[tid] = TableRuntime(
                        table_id=tid,
                        name=z.get("name", f"Table {tid}"),
                        camera_id=z.get("camera_id", "CAM-01").strip().upper(),
                        capacity=int(z.get("capacity", 4)),
                        zone_points=z.get("points", []),
                        reference_width=int(z.get("reference_width", 1280)),
                        reference_height=int(z.get("reference_height", 720)),
                    )
                else:
                    existing.name = z.get("name", existing.name)
                    existing.camera_id = z.get("camera_id", existing.camera_id).strip().upper()
                    existing.capacity = int(z.get("capacity", existing.capacity))
                    existing.zone_points = z.get("points", existing.zone_points)
                    existing.reference_width = int(z.get("reference_width", existing.reference_width))
                    existing.reference_height = int(z.get("reference_height", existing.reference_height))

            for removed_id in list(self._tables.keys()):
                if removed_id not in active_ids:
                    self._tables.pop(removed_id, None)

    def update(
        self,
        table_counts: Dict[str, int],
        camera_id: str = "CAM-01",
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """
        Advance table state machines using current person counts per table.
        Returns (completed_sessions, transition_events).
        """
        now = datetime.now(timezone.utc)
        completed_sessions: List[Dict[str, Any]] = []
        events: List[Dict[str, Any]] = []

        with self._lock:
            for tid, table in self._tables.items():
                if table.camera_id != camera_id:
                    continue

                count = int(table_counts.get(tid, 0))
                table.person_count = count

                if table.status == OccupancyStatus.FREE:
                    if count > 0:
                        if table.pending_occupy_since is None:
                            table.pending_occupy_since = now
                        elapsed = (now - table.pending_occupy_since).total_seconds()
                        table.pending_state = "CONFIRMING"
                        table.pending_progress = (
                            1.0 if self.confirm_seconds <= 0 else min(1.0, elapsed / self.confirm_seconds)
                        )
                        if elapsed >= self.confirm_seconds:
                            table.status = OccupancyStatus.OCCUPIED
                            table.occupancy_start_time = now
                            table.occupancy_end_time = None
                            table.peak_person_count = count
                            table.current_session_id = f"SES-{tid}-{uuid.uuid4().hex[:8].upper()}"
                            table.pending_occupy_since = None
                            table.pending_release_since = None
                            table.pending_state = None
                            table.pending_progress = 0.0
                            events.append(
                                {
                                    "event_id": f"EVT-{uuid.uuid4().hex[:10].upper()}",
                                    "timestamp": now,
                                    "category": "occupancy",
                                    "table_id": tid,
                                    "camera_id": table.camera_id,
                                    "description": f"{tid} became occupied ({count} person{'s' if count != 1 else ''}).",
                                    "metadata": {"status": "OCCUPIED", "person_count": count},
                                }
                            )
                    else:
                        table.pending_occupy_since = None
                        table.pending_state = None
                        table.pending_progress = 0.0

                elif table.status == OccupancyStatus.OCCUPIED:
                    if count > 0:
                        table.peak_person_count = max(table.peak_person_count, count)
                        table.pending_release_since = None
                        table.pending_state = None
                        table.pending_progress = 0.0
                    else:
                        if table.pending_release_since is None:
                            table.pending_release_since = now
                        elapsed = (now - table.pending_release_since).total_seconds()
                        table.pending_state = "RELEASING"
                        table.pending_progress = (
                            1.0 if self.release_seconds <= 0 else min(1.0, elapsed / self.release_seconds)
                        )
                        if elapsed >= self.release_seconds:
                            start_ts = table.occupancy_start_time or now
                            duration_sec = max(0.0, (now - start_ts).total_seconds())
                            session_id = table.current_session_id or f"SES-{tid}-{uuid.uuid4().hex[:8].upper()}"

                            completed_sessions.append(
                                {
                                    "session_id": session_id,
                                    "table_id": tid,
                                    "camera_id": table.camera_id,
                                    "start_time": start_ts,
                                    "end_time": now,
                                    "duration_seconds": round(duration_sec, 2),
                                    "person_count": max(1, table.peak_person_count),
                                }
                            )

                            table.status = OccupancyStatus.FREE
                            table.occupancy_end_time = now
                            table.last_session_duration = round(duration_sec, 2)
                            table.last_session_end_time = now
                            table.occupancy_start_time = None
                            table.current_session_id = None
                            table.peak_person_count = 0
                            table.pending_release_since = None
                            table.pending_occupy_since = None
                            table.pending_state = None
                            table.pending_progress = 0.0

                            events.append(
                                {
                                    "event_id": f"EVT-{uuid.uuid4().hex[:10].upper()}",
                                    "timestamp": now,
                                    "category": "occupancy",
                                    "table_id": tid,
                                    "camera_id": table.camera_id,
                                    "description": f"{tid} became free (session {self._format_duration(duration_sec)}).",
                                    "metadata": {
                                        "status": "FREE",
                                        "session_id": session_id,
                                        "duration_seconds": round(duration_sec, 2),
                                    },
                                }
                            )

        return completed_sessions, events

    def force_release_all(self, camera_id: Optional[str] = None) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """Finalize any currently open occupancy sessions (e.g. when stream stops)."""
        now = datetime.now(timezone.utc)
        completed_sessions: List[Dict[str, Any]] = []
        events: List[Dict[str, Any]] = []

        with self._lock:
            for tid, table in self._tables.items():
                if camera_id and table.camera_id != camera_id:
                    continue
                table.person_count = 0
                table.pending_occupy_since = None
                table.pending_release_since = None
                table.pending_state = None
                table.pending_progress = 0.0

                if table.status == OccupancyStatus.OCCUPIED and table.occupancy_start_time is not None:
                    duration_sec = max(0.0, (now - table.occupancy_start_time).total_seconds())
                    session_id = table.current_session_id or f"SES-{tid}-{uuid.uuid4().hex[:8].upper()}"
                    completed_sessions.append(
                        {
                            "session_id": session_id,
                            "table_id": tid,
                            "camera_id": table.camera_id,
                            "start_time": table.occupancy_start_time,
                            "end_time": now,
                            "duration_seconds": round(duration_sec, 2),
                            "person_count": max(1, table.peak_person_count),
                        }
                    )
                    table.last_session_duration = round(duration_sec, 2)
                    table.last_session_end_time = now
                    table.status = OccupancyStatus.FREE
                    table.occupancy_end_time = now
                    table.occupancy_start_time = None
                    table.current_session_id = None
                    table.peak_person_count = 0
                    events.append(
                        {
                            "event_id": f"EVT-{uuid.uuid4().hex[:10].upper()}",
                            "timestamp": now,
                            "category": "occupancy",
                            "table_id": tid,
                            "camera_id": table.camera_id,
                            "description": f"{tid} session finalized on camera stop ({self._format_duration(duration_sec)}).",
                            "metadata": {"status": "FREE", "session_id": session_id},
                        }
                    )
        return completed_sessions, events

    def get_snapshot(self) -> List[Dict[str, Any]]:
        now = datetime.now(timezone.utc)
        with self._lock:
            out: List[Dict[str, Any]] = []
            for tid in sorted(self._tables.keys()):
                t = self._tables[tid]
                duration = 0.0
                if t.status == OccupancyStatus.OCCUPIED and t.occupancy_start_time is not None:
                    duration = max(0.0, (now - t.occupancy_start_time).total_seconds())
                out.append(
                    {
                        "table_id": t.table_id,
                        "name": t.name,
                        "camera_id": t.camera_id,
                        "capacity": t.capacity,
                        "status": t.status.value,
                        "person_count": t.person_count,
                        "occupancy_start_time": t.occupancy_start_time.isoformat()
                        if t.occupancy_start_time
                        else None,
                        "occupancy_end_time": t.occupancy_end_time.isoformat() if t.occupancy_end_time else None,
                        "duration_seconds": round(duration, 1),
                        "current_session_id": t.current_session_id,
                        "last_session_duration": t.last_session_duration,
                        "last_session_end_time": t.last_session_end_time.isoformat()
                        if t.last_session_end_time
                        else None,
                        "zone_points": t.zone_points,
                        "reference_width": t.reference_width,
                        "reference_height": t.reference_height,
                        "pending_state": t.pending_state,
                        "pending_progress": round(t.pending_progress, 2),
                    }
                )
            return out

    def get_dashboard_stats(self) -> Dict[str, Any]:
        tables = self.get_snapshot()
        total = len(tables)
        occupied = sum(1 for t in tables if t["status"] == OccupancyStatus.OCCUPIED.value)
        available = max(0, total - occupied)
        pct = round((occupied / total) * 100.0, 1) if total > 0 else 0.0
        total_people = sum(int(t["person_count"]) for t in tables)
        return {
            "total_tables": total,
            "occupied_tables": occupied,
            "available_tables": available,
            "occupancy_percentage": pct,
            "people_at_tables": total_people,
        }

    @staticmethod
    def _format_duration(seconds: float) -> str:
        total = int(max(0, seconds))
        mins, secs = divmod(total, 60)
        hrs, mins = divmod(mins, 60)
        if hrs > 0:
            return f"{hrs:02d}:{mins:02d}:{secs:02d}"
        return f"{mins:02d}:{secs:02d}"
