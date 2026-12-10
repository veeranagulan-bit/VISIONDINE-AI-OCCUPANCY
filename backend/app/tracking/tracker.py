"""Track persistence and occlusion smoothing on top of ByteTrack / BoT-SORT."""

import time
from dataclasses import dataclass
from typing import Any, Dict, List


@dataclass
class TrackMeta:
    track_id: int
    persistence_frames: int = 0
    last_seen: float = 0.0
    last_table_id: str | None = None


class TrackPersistenceManager:
    """Maintains per-track persistence counts and prunes stale tracks."""

    def __init__(self, min_persistence_frames: int = 3, stale_timeout_seconds: float = 15.0) -> None:
        self.min_persistence_frames = max(1, min_persistence_frames)
        self.stale_timeout_seconds = stale_timeout_seconds
        self._tracks: Dict[int, TrackMeta] = {}

    def set_min_persistence(self, frames: int) -> None:
        self.min_persistence_frames = max(1, int(frames))

    def reset(self) -> None:
        self._tracks.clear()

    def update(self, raw_detections: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        now = time.monotonic()
        enriched: List[Dict[str, Any]] = []

        for det in raw_detections:
            tid = int(det["track_id"])
            if tid < 0:
                # Synthetic fallback ID when tracker couldn't assign an ID
                persistence = 1
            else:
                meta = self._tracks.get(tid)
                if meta is None:
                    meta = TrackMeta(track_id=tid, persistence_frames=1, last_seen=now)
                    self._tracks[tid] = meta
                else:
                    meta.persistence_frames += 1
                    meta.last_seen = now
                persistence = meta.persistence_frames

            enriched.append(
                {
                    **det,
                    "persistence_frames": persistence,
                    "is_confirmed_track": (
                        persistence >= self.min_persistence_frames
                        or float(det.get("confidence", 0.0)) >= 0.55
                        or tid < 0
                    ),
                }
            )

        # Prune stale track entries to prevent unbounded memory growth
        expired = [
            tid for tid, meta in self._tracks.items() if (now - meta.last_seen) > self.stale_timeout_seconds
        ]
        for tid in expired:
            self._tracks.pop(tid, None)

        return enriched
