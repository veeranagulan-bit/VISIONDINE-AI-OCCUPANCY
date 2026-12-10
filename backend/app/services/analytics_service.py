"""Analytics and CSV export service computed strictly from real MongoDB occupancy sessions."""

import csv
import io
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from pymongo import DESCENDING

from app.database.mongo import mongo_manager
from app.services.state_service import app_state


def resolve_date_range(
    range_key: str = "7d",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> Tuple[datetime, datetime]:
    now = datetime.now(timezone.utc)
    if range_key == "today":
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        return start, now
    if range_key == "30d":
        return now - timedelta(days=30), now
    if range_key == "custom" and start_date and end_date:
        try:
            s = datetime.fromisoformat(start_date.replace("Z", "+00:00"))
            e = datetime.fromisoformat(end_date.replace("Z", "+00:00"))
            if s.tzinfo is None:
                s = s.replace(tzinfo=timezone.utc)
            if e.tzinfo is None:
                e = e.replace(tzinfo=timezone.utc)
            if e.hour == 0 and e.minute == 0 and e.second == 0:
                e = e + timedelta(days=1) - timedelta(seconds=1)
            return s, e
        except ValueError:
            pass
    return now - timedelta(days=7), now


async def fetch_sessions(
    start: datetime,
    end: datetime,
    table_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    if not mongo_manager.connected or mongo_manager.db is None:
        return []
    query: Dict[str, Any] = {"start_time": {"$gte": start, "$lte": end}}
    if table_id and table_id.upper() != "ALL":
        query["table_id"] = table_id.strip().upper()
    cursor = mongo_manager.db.occupancy_sessions.find(query, {"_id": 0}).sort("start_time", DESCENDING)
    return await cursor.to_list(length=5000)


async def compute_analytics(
    range_key: str = "7d",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> Dict[str, Any]:
    start, end = resolve_date_range(range_key, start_date, end_date)
    sessions = await fetch_sessions(start, end)
    tables = app_state.occupancy_engine.get_snapshot()
    table_ids = [t["table_id"] for t in tables] or ["T01", "T02", "T03", "T04", "T05", "T06"]

    total_sessions = len(sessions)
    durations = [float(s.get("duration_seconds", 0.0)) for s in sessions]
    avg_duration = round(sum(durations) / total_sessions, 1) if total_sessions > 0 else 0.0

    # Sweep-line algorithm for true peak simultaneous occupied tables from real sessions
    sweep_points: List[Tuple[datetime, int]] = []
    for s in sessions:
        st = s.get("start_time")
        et = s.get("end_time")
        if isinstance(st, datetime) and isinstance(et, datetime):
            sweep_points.append((st, 1))
            sweep_points.append((et, -1))
    sweep_points.sort(key=lambda x: (x[0], x[1]))

    current_occ = 0
    peak_occupancy = 0
    for _, delta in sweep_points:
        current_occ += delta
        if current_occ > peak_occupancy:
            peak_occupancy = current_occ

    # Also consider current live occupied count if within selected window
    live_occ = sum(1 for t in tables if t["status"] == "OCCUPIED")
    if end >= datetime.now(timezone.utc) - timedelta(minutes=5):
        peak_occupancy = max(peak_occupancy, live_occ)

    # Per-table aggregation
    per_table_sessions: Dict[str, int] = {tid: 0 for tid in table_ids}
    per_table_duration: Dict[str, float] = {tid: 0.0 for tid in table_ids}
    for s in sessions:
        tid = s.get("table_id", "")
        if tid not in per_table_sessions:
            per_table_sessions[tid] = 0
            per_table_duration[tid] = 0.0
        per_table_sessions[tid] += 1
        per_table_duration[tid] += float(s.get("duration_seconds", 0.0))

    window_seconds = max(60.0, (end - start).total_seconds())
    table_utilization: List[Dict[str, Any]] = []
    for tid in sorted(per_table_sessions.keys()):
        cnt = per_table_sessions[tid]
        tot_dur = per_table_duration[tid]
        util_pct = round(min(100.0, (tot_dur / window_seconds) * 100.0), 2)
        table_utilization.append(
            {
                "table_id": tid,
                "sessions": cnt,
                "total_duration_seconds": round(tot_dur, 1),
                "avg_duration_seconds": round(tot_dur / cnt, 1) if cnt > 0 else 0.0,
                "utilization_pct": util_pct,
            }
        )

    most_occupied = None
    least_occupied = None
    if total_sessions > 0 and table_utilization:
        by_dur = sorted(table_utilization, key=lambda x: (x["total_duration_seconds"], x["sessions"]))
        least_occupied = by_dur[0]["table_id"]
        most_occupied = by_dur[-1]["table_id"]

    # Daily occupancy trend
    daily_buckets: Dict[str, Dict[str, Any]] = defaultdict(lambda: {"sessions": 0, "occupied_minutes": 0.0})
    hourly_buckets: Dict[int, int] = {h: 0 for h in range(24)}
    for s in sessions:
        st = s.get("start_time")
        if isinstance(st, datetime):
            day_key = st.astimezone(timezone.utc).strftime("%Y-%m-%d")
            daily_buckets[day_key]["sessions"] += 1
            daily_buckets[day_key]["occupied_minutes"] += float(s.get("duration_seconds", 0.0)) / 60.0
            hourly_buckets[st.astimezone(timezone.utc).hour] += 1

    occupancy_trend = [
        {
            "date": day,
            "sessions": vals["sessions"],
            "occupied_minutes": round(vals["occupied_minutes"], 1),
        }
        for day, vals in sorted(daily_buckets.items())
    ]

    hourly_occupancy = [
        {"hour": f"{h:02d}:00", "sessions": hourly_buckets[h]} for h in range(24)
    ]

    # Free vs occupied distribution across tables (real-time + window utilization)
    total_table_count = max(1, len(table_ids))
    avg_turnover = round(total_sessions / total_table_count, 2)
    occupied_now = live_occ
    free_now = max(0, total_table_count - occupied_now)

    return {
        "range": range_key,
        "start_time": start.isoformat(),
        "end_time": end.isoformat(),
        "database_connected": mongo_manager.connected,
        "has_data": total_sessions > 0,
        "summary": {
            "total_sessions": total_sessions,
            "avg_duration_seconds": avg_duration,
            "peak_occupancy": peak_occupancy,
            "most_occupied_table": most_occupied,
            "least_occupied_table": least_occupied,
            "avg_table_turnover": avg_turnover,
        },
        "table_utilization": table_utilization,
        "occupancy_trend": occupancy_trend,
        "hourly_occupancy": hourly_occupancy,
        "free_vs_occupied": [
            {"name": "Occupied", "value": occupied_now},
            {"name": "Available", "value": free_now},
        ],
    }


def sessions_to_csv(sessions: List[Dict[str, Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        ["session_id", "table_id", "start_time", "end_time", "duration_seconds", "person_count", "camera_id"]
    )
    for s in sessions:
        st = s.get("start_time")
        et = s.get("end_time")
        writer.writerow(
            [
                s.get("session_id", ""),
                s.get("table_id", ""),
                st.isoformat() if isinstance(st, datetime) else str(st or ""),
                et.isoformat() if isinstance(et, datetime) else str(et or ""),
                s.get("duration_seconds", 0),
                s.get("person_count", 0),
                s.get("camera_id", "CAM-01"),
            ]
        )
    return buf.getvalue()
