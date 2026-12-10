import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Upload,
  Video,
  Wifi,
  WifiOff,
} from "lucide-react";
import { api, getVideoStreamUrl } from "../services/api";
import type {
  CameraLiveStatus,
  DetectionBox,
  ModelStatus,
  TableLiveState,
} from "../types/visiondine";
import { formatDurationMMSS, useSyncedDuration } from "../hooks/useServerTimer";

interface LiveVideoPanelProps {
  camera: CameraLiveStatus | null;
  model: ModelStatus | null;
  tables: TableLiveState[];
  detections: DetectionBox[];
  serverOffsetMs: number;
  compact?: boolean;
}

function TableBadgeTimer({
  table,
  serverOffsetMs,
  paused,
}: {
  table: TableLiveState;
  serverOffsetMs: number;
  paused: boolean;
}) {
  const dur = useSyncedDuration(
    table.occupancy_start_time,
    serverOffsetMs,
    table.status === "OCCUPIED",
    paused,
    table.duration_seconds
  );
  return (
    <span>
      {table.table_id} | {table.status === "OCCUPIED" ? formatDurationMMSS(dur) : "FREE"}
    </span>
  );
}

export function LiveVideoPanel({
  camera,
  model,
  tables,
  detections,
  serverOffsetMs,
  compact = false,
}: LiveVideoPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [sourceMode, setSourceMode] = useState<"video" | "webcam" | "rtsp">("video");
  const [rtspUrl, setRtspUrl] = useState("");
  const [webcamIndex, setWebcamIndex] = useState(0);
  const [selectedVideo, setSelectedVideo] = useState("");
  const [availableVideos, setAvailableVideos] = useState<
    Array<{ filename: string; path: string; size_mb: number }>
  >([]);
  const [overlayMode, setOverlayMode] = useState<"backend" | "vector">("backend");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [streamKey, setStreamKey] = useState(0);

  const refreshVideos = async () => {
    try {
      const res = await api.listVideos();
      setAvailableVideos(res.videos);
      if (!selectedVideo && res.videos.length > 0) {
        setSelectedVideo(res.videos[0].path);
      }
    } catch {
      // ignore if backend temporarily unavailable
    }
  };

  useEffect(() => {
    refreshVideos();
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const isConnected = camera?.status === "connected" || camera?.status === "paused";
  const isPaused = camera?.status === "paused";

  const handleStart = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await api.startCamera({
        camera_id: camera?.camera_id || "CAM-01",
        source_type: sourceMode,
        source: sourceMode === "rtsp" ? rtspUrl : sourceMode === "video" ? selectedVideo : undefined,
        webcam_index: webcamIndex,
        loop_video: true,
      });
      setStreamKey((k) => k + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to start stream.");
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await api.stopCamera();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to stop stream.");
    } finally {
      setBusy(false);
    }
  };

  const handlePauseResume = async () => {
    setBusy(true);
    setActionError(null);
    try {
      if (isPaused) await api.resumeCamera();
      else await api.pauseCamera();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to toggle pause.");
    } finally {
      setBusy(false);
    }
  };

  const handleRestart = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await api.restartCamera();
      setStreamKey((k) => k + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to restart stream.");
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = async (file: File) => {
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.uploadVideo(file, true, camera?.camera_id || "CAM-01");
      setSourceMode("video");
      setSelectedVideo(res.path);
      setStreamKey((k) => k + 1);
      await refreshVideos();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      await containerRef.current.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  };

  const frameW = camera?.frame_width || 1280;
  const frameH = camera?.frame_height || 720;

  return (
    <div ref={containerRef} className="vd-card flex flex-col overflow-hidden p-4">
      <input
        ref={fileInputRef}
        type="file"
        accept=".mp4,.avi,.mov,.mkv,.webm"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleUpload(file);
          e.target.value = "";
        }}
      />

      {/* Calm Minimal Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[rgba(201,212,184,0.14)] bg-[#0F110D]/70">
            <Video className="h-4 w-4 text-[#7FA8A3]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono-tech text-xs font-medium text-[#F0E5C8]">
                {camera?.camera_id || "CAM-01"}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono-tech text-[10px] uppercase ${
                  camera?.status === "connected"
                    ? "bg-[#8BCB83]/15 text-[#8BCB83]"
                    : camera?.status === "paused"
                    ? "bg-[#E6B66A]/15 text-[#E6B66A]"
                    : camera?.status === "error"
                    ? "bg-[#E65B52]/15 text-[#E65B52]"
                    : "bg-[#7F8A6A]/15 text-[#A4AD96]"
                }`}
              >
                {camera?.status === "connected" ? (
                  <Wifi className="h-3 w-3" />
                ) : (
                  <WifiOff className="h-3 w-3" />
                )}
                {camera?.status || "standby"}
              </span>
            </div>
            <p className="font-mono-tech text-[11px] text-[#7F8A6A]">
              {camera?.resolution || "1280x720"} · {camera?.processing_fps?.toFixed(1) || "0.0"} FPS ·{" "}
              {model?.is_loaded ? model.active_model : "AI Offline"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-full border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/60 p-0.5 font-mono-tech text-[10px]">
            <button
              onClick={() => setOverlayMode("backend")}
              className={`rounded-full px-2.5 py-1 transition ${
                overlayMode === "backend" ? "bg-[#222A20] text-[#F0E5C8]" : "text-[#7F8A6A]"
              }`}
            >
              CV Overlay
            </button>
            <button
              onClick={() => setOverlayMode("vector")}
              className={`rounded-full px-2.5 py-1 transition ${
                overlayMode === "vector" ? "bg-[#222A20] text-[#F0E5C8]" : "text-[#7F8A6A]"
              }`}
            >
              Vector HUD
            </button>
          </div>

          <button
            onClick={toggleFullscreen}
            title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
            className="rounded-full border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/60 p-1.5 text-[#A4AD96] transition hover:border-[#7FA8A3]/50 hover:text-[#F0E5C8]"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Viewport with integrated Drag & Drop when idle */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) handleUpload(file);
        }}
        className={`relative w-full overflow-hidden rounded-xl border transition ${
          isDragging
            ? "border-[#7FA8A3] bg-[#7FA8A3]/10"
            : "border-[rgba(201,212,184,0.12)] bg-[#0F110D]/55"
        } ${compact ? "aspect-video max-h-[380px]" : "aspect-video"}`}
      >
        {isConnected ? (
          <>
            <img
              key={`${streamKey}-${overlayMode}`}
              src={getVideoStreamUrl(overlayMode === "backend")}
              alt="Live CCTV Processed Feed"
              className="h-full w-full object-contain"
            />
            {overlayMode === "vector" && (
              <svg
                viewBox={`0 0 ${frameW} ${frameH}`}
                preserveAspectRatio="xMidYMid meet"
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                {tables.map((t) => {
                  if (!t.zone_points || t.zone_points.length < 3) return null;
                  const sx = frameW / Math.max(1, t.reference_width || 1280);
                  const sy = frameH / Math.max(1, t.reference_height || 720);
                  const pts = t.zone_points.map((p) => `${p[0] * sx},${p[1] * sy}`).join(" ");
                  const isOcc = t.status === "OCCUPIED";
                  const stroke = isOcc ? "#E65B52" : "#8BCB83";
                  const fill = isOcc ? "rgba(230, 91, 82, 0.18)" : "rgba(139, 203, 131, 0.16)";
                  return (
                    <g key={t.table_id}>
                      <polygon points={pts} fill={fill} stroke={stroke} strokeWidth={3} />
                    </g>
                  );
                })}
                {detections.map((d) => {
                  const [x1, y1, x2, y2] = d.bbox;
                  const color = d.table_id ? "#E65B52" : "#7FA8A3";
                  return (
                    <g key={`${d.track_id}-${x1}`}>
                      <rect
                        x={x1}
                        y={y1}
                        width={Math.max(4, x2 - x1)}
                        height={Math.max(4, y2 - y1)}
                        fill="none"
                        stroke={color}
                        strokeWidth={2}
                      />
                      <circle cx={d.foot_point[0]} cy={d.foot_point[1]} r={5} fill="#F0E5C8" />
                    </g>
                  );
                })}
              </svg>
            )}

            <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap gap-1.5">
              {tables.map((t) => (
                <span
                  key={t.table_id}
                  className={`rounded-full border px-2.5 py-0.5 font-mono-tech text-[10px] backdrop-blur-md ${
                    t.status === "OCCUPIED"
                      ? "border-[#E65B52]/50 bg-[#0F110D]/80 text-[#E65B52]"
                      : "border-[#8BCB83]/40 bg-[#0F110D]/80 text-[#8BCB83]"
                  }`}
                >
                  <TableBadgeTimer table={t} serverOffsetMs={serverOffsetMs} paused={isPaused} />
                </span>
              ))}
            </div>
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#7FA8A3]/35 bg-[#151A14]/70">
              <Camera className="h-5 w-5 text-[#7FA8A3]" />
            </div>
            <p className="font-editorial text-3xl text-[#F0E5C8]">
              {camera?.status === "connecting"
                ? "Establishing Camera Stream..."
                : camera?.status === "error"
                ? "Stream Disconnected"
                : "Drop Restaurant CCTV Footage"}
            </p>
            <p className="mt-1 max-w-md text-xs text-[#A4AD96]">
              {camera?.last_error ||
                "Drag an MP4 file here, or choose Upload, Webcam, or RTSP stream below to start YOLO26x detection."}
            </p>
            <button
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#F0E5C8]/25 bg-[#F0E5C8] px-4 py-1.5 font-mono-tech text-[11px] uppercase tracking-wider text-[#0F110D] transition hover:bg-white disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              Select MP4 Video
            </button>
          </div>
        )}
      </div>

      {/* Unified Sleek Transport Bar */}
      <div className="mt-3 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Source Selector Pill */}
          <div className="inline-flex rounded-full border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/60 p-0.5 font-mono-tech text-[10px]">
            {(
              [
                { id: "video", label: "MP4" },
                { id: "webcam", label: "Webcam" },
                { id: "rtsp", label: "RTSP" },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                onClick={() => setSourceMode(mode.id)}
                className={`rounded-full px-3 py-1 uppercase transition ${
                  sourceMode === mode.id
                    ? "bg-[#222A20] text-[#F0E5C8]"
                    : "text-[#7F8A6A] hover:text-[#A4AD96]"
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {/* Inline Source Target Input */}
          <div className="min-w-[180px] flex-1">
            {sourceMode === "video" && availableVideos.length > 0 && (
              <select
                value={selectedVideo}
                onChange={(e) => setSelectedVideo(e.target.value)}
                className="w-full rounded-full border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/60 px-3 py-1 font-mono-tech text-[11px] text-[#F0E5C8] focus:border-[#7FA8A3] focus:outline-none"
              >
                {availableVideos.map((v) => (
                  <option key={v.path} value={v.path} className="bg-[#151A14]">
                    {v.filename} ({v.size_mb} MB)
                  </option>
                ))}
              </select>
            )}
            {sourceMode === "webcam" && (
              <div className="flex items-center gap-2 px-2">
                <span className="font-mono-tech text-[11px] text-[#7F8A6A]">Device #</span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={webcamIndex}
                  onChange={(e) => setWebcamIndex(Number(e.target.value))}
                  className="w-16 rounded-full border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/60 px-2.5 py-1 font-mono-tech text-[11px] text-[#F0E5C8] focus:outline-none"
                />
              </div>
            )}
            {sourceMode === "rtsp" && (
              <input
                type="text"
                placeholder="rtsp://user:pass@ip:554/stream1"
                value={rtspUrl}
                onChange={(e) => setRtspUrl(e.target.value)}
                className="w-full rounded-full border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/60 px-3 py-1 font-mono-tech text-[11px] text-[#F0E5C8] placeholder-[#7F8A6A] focus:border-[#7FA8A3] focus:outline-none"
              />
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-1.5">
            <button
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-full border border-[rgba(201,212,184,0.16)] bg-[#0F110D]/60 px-3 py-1.5 font-mono-tech text-[10px] uppercase text-[#F0E5C8] transition hover:border-[#7FA8A3] disabled:opacity-50"
            >
              <Upload className="h-3 w-3 text-[#7FA8A3]" />
              Upload
            </button>

            <button
              disabled={busy}
              onClick={handleStart}
              className="inline-flex items-center gap-1 rounded-full bg-[#7FA8A3] px-3.5 py-1.5 font-mono-tech text-[10px] font-medium uppercase text-[#0F110D] transition hover:bg-[#93bab5] disabled:opacity-50"
            >
              <Play className="h-3 w-3" />
              Start
            </button>

            {isConnected && (
              <>
                <button
                  disabled={busy}
                  onClick={handlePauseResume}
                  className="rounded-full border border-[rgba(201,212,184,0.16)] bg-[#0F110D]/60 p-1.5 text-[#F0E5C8] hover:border-[#E6B66A]"
                  title={isPaused ? "Resume" : "Pause"}
                >
                  {isPaused ? (
                    <Play className="h-3.5 w-3.5 text-[#8BCB83]" />
                  ) : (
                    <Pause className="h-3.5 w-3.5 text-[#E6B66A]" />
                  )}
                </button>
                <button
                  disabled={busy}
                  onClick={handleRestart}
                  className="rounded-full border border-[rgba(201,212,184,0.16)] bg-[#0F110D]/60 p-1.5 text-[#F0E5C8] hover:border-[#7FA8A3]"
                  title="Restart"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
                <button
                  disabled={busy}
                  onClick={handleStop}
                  className="rounded-full border border-[#E65B52]/40 bg-[#E65B52]/10 p-1.5 text-[#E65B52] hover:bg-[#E65B52]/20"
                  title="Stop"
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {actionError && (
          <div className="rounded-xl border border-[#E65B52]/40 bg-[#E65B52]/10 px-3 py-1.5 text-xs text-[#E65B52]">
            {actionError}
          </div>
        )}
      </div>
    </div>
  );
}
