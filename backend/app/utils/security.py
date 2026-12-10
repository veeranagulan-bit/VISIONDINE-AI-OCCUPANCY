"""Privacy, credential masking, and upload security helpers."""

import re
import time
from pathlib import Path
from typing import Tuple
from urllib.parse import urlparse, urlunparse

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".webm"}
ALLOWED_VIDEO_MIME_PREFIXES = ("video/", "application/octet-stream")
RTSP_CRED_PATTERN = re.compile(r"(rtsp[s]?://)([^:/@\s]+):([^/@\s]+)@", re.IGNORECASE)


def mask_rtsp_url(url: str | None) -> str:
    """Mask embedded username/password credentials in RTSP or HTTP stream URLs."""
    if not url:
        return ""
    masked = RTSP_CRED_PATTERN.sub(r"\1***:***@", url)
    try:
        parsed = urlparse(masked)
        if parsed.password:
            host = parsed.hostname or ""
            port = f":{parsed.port}" if parsed.port else ""
            netloc = f"***:***@{host}{port}"
            return urlunparse(parsed._replace(netloc=netloc))
    except ValueError:
        pass
    return masked


def sanitize_filename(filename: str) -> str:
    """Return a safe single-segment filename without directory traversal."""
    base = Path(filename).name
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", base)
    return cleaned or f"upload_{int(time.time())}.mp4"


def validate_video_upload(filename: str, content_type: str | None, size_bytes: int, max_mb: int) -> Tuple[bool, str]:
    """Validate uploaded video extension, MIME type, and file size."""
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_VIDEO_EXTENSIONS:
        return False, f"Unsupported video format '{ext}'. Allowed: {', '.join(sorted(ALLOWED_VIDEO_EXTENSIONS))}"
    if content_type and not any(content_type.startswith(prefix) for prefix in ALLOWED_VIDEO_MIME_PREFIXES):
        return False, f"Invalid content type '{content_type}' for video upload."
    max_bytes = max_mb * 1024 * 1024
    if size_bytes <= 0:
        return False, "Uploaded video file is empty."
    if size_bytes > max_bytes:
        return False, f"Video exceeds maximum allowed size of {max_mb} MB."
    return True, ""


def cleanup_expired_uploads(upload_dir: Path, retention_hours: int) -> int:
    """Remove uploaded temporary footage older than retention_hours for privacy compliance."""
    if not upload_dir.exists():
        return 0
    cutoff = time.time() - (retention_hours * 3600)
    removed = 0
    for item in upload_dir.iterdir():
        if item.is_file() and item.suffix.lower() in ALLOWED_VIDEO_EXTENSIONS:
            try:
                if item.stat().st_mtime < cutoff:
                    item.unlink(missing_ok=True)
                    removed += 1
            except OSError:
                continue
    return removed
