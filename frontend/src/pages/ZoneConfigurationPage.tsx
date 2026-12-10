import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, RefreshCw, RotateCcw, Save, Trash2 } from "lucide-react";
import { motion } from "framer-motion";
import { api, getVideoSnapshotUrl } from "../services/api";
import type { CameraLiveStatus, ZoneConfig } from "../types/visiondine";

export function ZoneConfigurationPage({ camera }: { camera: CameraLiveStatus | null }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zones, setZones] = useState<ZoneConfig[]>([]);
  const [selectedId, setSelectedId] = useState<string>("T01");
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [drawingMode, setDrawingMode] = useState(false);
  const [draftPoints, setDraftPoints] = useState<number[][]>([]);
  const [newTableId, setNewTableId] = useState("");
  const [snapshotTick, setSnapshotTick] = useState(Date.now());
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refWidth = camera?.frame_width || 1280;
  const refHeight = camera?.frame_height || 720;

  const loadZones = useCallback(async () => {
    try {
      const res = await api.getZones();
      setZones(res.zones);
      if (res.zones.length > 0 && !res.zones.some((z) => z.table_id === selectedId)) {
        setSelectedId(res.zones[0].table_id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load zones.");
    }
  }, [selectedId]);

  useEffect(() => {
    loadZones();
  }, [loadZones]);

  const toCanvasCoords = (clientX: number, clientY: number): [number, number] | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * refWidth;
    const y = ((clientY - rect.top) / rect.height) * refHeight;
    return [
      Math.round(Math.max(0, Math.min(refWidth, x))),
      Math.round(Math.max(0, Math.min(refHeight, y))),
    ];
  };

  const activeZone = zones.find((z) => z.table_id === selectedId) || null;

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!drawingMode) return;
    const pt = toCanvasCoords(e.clientX, e.clientY);
    if (!pt) return;
    setDraftPoints((prev) => [...prev, pt]);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingIdx === null || !activeZone) return;
    const pt = toCanvasCoords(e.clientX, e.clientY);
    if (!pt) return;

    // Convert active frame coords back into zone's reference coordinate system
    const rx = (pt[0] / refWidth) * activeZone.reference_width;
    const ry = (pt[1] / refHeight) * activeZone.reference_height;

    setZones((prev) =>
      prev.map((z) =>
        z.table_id === activeZone.table_id
          ? {
              ...z,
              points: z.points.map((p, i) => (i === draggingIdx ? [Math.round(rx), Math.round(ry)] : p)),
            }
          : z
      )
    );
  };

  const handleSaveSelected = async () => {
    if (!activeZone) return;
    setError(null);
    setStatusMsg(null);
    try {
      await api.saveZone(activeZone);
      setStatusMsg(`Saved polygon zone for ${activeZone.table_id}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save zone.");
    }
  };

  const handleCreateDrawnZone = async () => {
    setError(null);
    setStatusMsg(null);
    const tid = newTableId.trim().toUpperCase();
    if (!tid) {
      setError("Enter a Table ID (e.g. T01 or T07) before saving.");
      return;
    }
    if (draftPoints.length < 3) {
      setError("Click at least 3 vertices on the CCTV frame.");
      return;
    }
    try {
      const res = await api.saveZone({
        table_id: tid,
        name: `Table ${tid}`,
        camera_id: camera?.camera_id || "CAM-01",
        capacity: 4,
        points: draftPoints,
        reference_width: refWidth,
        reference_height: refHeight,
        enabled: true,
      });
      setZones(res.zones);
      setSelectedId(tid);
      setDrawingMode(false);
      setDraftPoints([]);
      setNewTableId("");
      setStatusMsg(`Created polygon zone for ${tid}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid polygon.");
    }
  };

  const handleDeleteZone = async (tid: string) => {
    setError(null);
    try {
      const res = await api.deleteZone(tid);
      setZones(res.zones);
      setStatusMsg(`Deleted zone ${tid}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete zone.");
    }
  };

  const handleReload = async () => {
    setError(null);
    try {
      const res = await api.reloadZones();
      setZones(res.zones);
      setStatusMsg("Reloaded persisted zones from server.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reload zones.");
    }
  };

  const handleResetDefaults = async () => {
    setError(null);
    try {
      const res = await api.resetDefaultZones();
      setZones(res.zones);
      setStatusMsg("Restored default T01–T06 polygon calibration.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset zones.");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-3xl text-[#F0E5C8]">Polygon Zone Calibration</h2>
          <p className="text-xs text-[#A4AD96]">
            Initial zones are calibrated for one fixed camera angle ({refWidth}x{refHeight}) and scale proportionally across resolutions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setSnapshotTick(Date.now())}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#151A14] px-3 py-1.5 text-xs text-[#F0E5C8] hover:border-[#7FA8A3]"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#7FA8A3]" />
            Grab Frame
          </button>
          <button
            onClick={handleReload}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#151A14] px-3 py-1.5 text-xs text-[#F0E5C8] hover:border-[#7FA8A3]"
          >
            Reload Saved
          </button>
          <button
            onClick={handleResetDefaults}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#151A14] px-3 py-1.5 text-xs text-[#E6B66A] hover:border-[#E6B66A]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset T01–T06
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-[#E65B52]/40 bg-[#E65B52]/10 px-4 py-2 text-xs text-[#E65B52]">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-xl border border-[#8BCB83]/40 bg-[#8BCB83]/10 px-4 py-2 text-xs text-[#8BCB83]">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Interactive Canvas */}
        <div className="vd-card p-4 xl:col-span-9">
          <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-[rgba(201,212,184,0.14)] bg-[#0F110D]">
            <img
              src={getVideoSnapshotUrl(false, snapshotTick)}
              alt="CCTV Calibration Frame"
              className="h-full w-full select-none object-contain"
              draggable={false}
            />
            <svg
              ref={svgRef}
              viewBox={`0 0 ${refWidth} ${refHeight}`}
              preserveAspectRatio="xMidYMid meet"
              onClick={handleSvgClick}
              onPointerMove={handlePointerMove}
              onPointerUp={() => setDraggingIdx(null)}
              onPointerLeave={() => setDraggingIdx(null)}
              className={`absolute inset-0 h-full w-full ${drawingMode ? "cursor-crosshair" : "cursor-default"}`}
            >
              {zones.map((z) => {
                const isSel = z.table_id === selectedId;
                const sx = refWidth / Math.max(1, z.reference_width);
                const sy = refHeight / Math.max(1, z.reference_height);
                const scaledPts = z.points.map((p) => [p[0] * sx, p[1] * sy]);
                const polyStr = scaledPts.map((p) => `${p[0]},${p[1]}`).join(" ");
                const cx = scaledPts.reduce((acc, p) => acc + p[0], 0) / Math.max(1, scaledPts.length);
                const cy = scaledPts.reduce((acc, p) => acc + p[1], 0) / Math.max(1, scaledPts.length);

                return (
                  <g key={z.table_id} onClick={() => !drawingMode && setSelectedId(z.table_id)}>
                    <polygon
                      points={polyStr}
                      fill={isSel ? "rgba(127, 168, 163, 0.28)" : "rgba(139, 203, 131, 0.14)"}
                      stroke={isSel ? "#F0E5C8" : "#8BCB83"}
                      strokeWidth={isSel ? 3 : 2}
                    />
                    <text
                      x={cx}
                      y={cy}
                      textAnchor="middle"
                      fill="#F0E5C8"
                      fontSize="22"
                      fontFamily="Geist Mono, monospace"
                    >
                      {z.table_id}
                    </text>

                    {isSel &&
                      !drawingMode &&
                      scaledPts.map((pt, idx) => (
                        <circle
                          key={idx}
                          cx={pt[0]}
                          cy={pt[1]}
                          r={9}
                          fill="#7FA8A3"
                          stroke="#0F110D"
                          strokeWidth={2.5}
                          className="cursor-grab active:cursor-grabbing"
                          onPointerDown={(ev) => {
                            ev.stopPropagation();
                            setDraggingIdx(idx);
                          }}
                        />
                      ))}
                  </g>
                );
              })}

              {drawingMode && draftPoints.length > 0 && (
                <g>
                  <polygon
                    points={draftPoints.map((p) => `${p[0]},${p[1]}`).join(" ")}
                    fill="rgba(230, 182, 106, 0.22)"
                    stroke="#E6B66A"
                    strokeWidth={3}
                  />
                  {draftPoints.map((pt, i) => (
                    <circle key={i} cx={pt[0]} cy={pt[1]} r={7} fill="#E6B66A" />
                  ))}
                </g>
              )}
            </svg>
          </div>
          <p className="mt-2 font-mono-tech text-[11px] text-[#7F8A6A]">
            {drawingMode
              ? "Click on the CCTV frame to place polygon vertices, then enter a Table ID and Save New Zone."
              : "Click any table polygon to select it, then drag its sage control vertices to adjust corners."}
          </p>
        </div>

        {/* Zone Inspector Sidebar */}
        <div className="vd-card flex flex-col justify-between p-4 xl:col-span-3">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-editorial text-xl text-[#F0E5C8]">Zone Controls</h3>
              <button
                onClick={() => {
                  setDrawingMode((v) => !v);
                  setDraftPoints([]);
                }}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs ${
                  drawingMode
                    ? "bg-[#E6B66A] text-[#0F110D]"
                    : "border border-[rgba(201,212,184,0.15)] bg-[#151A14] text-[#F0E5C8]"
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                {drawingMode ? "Cancel Draw" : "Draw New"}
              </button>
            </div>

            {drawingMode ? (
              <div className="space-y-3 rounded-xl border border-[#E6B66A]/30 bg-[#151A14] p-3">
                <input
                  placeholder="Table ID (e.g. T07)"
                  value={newTableId}
                  onChange={(e) => setNewTableId(e.target.value)}
                  className="w-full rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#0F110D] px-3 py-1.5 font-mono-tech text-xs text-[#F0E5C8]"
                />
                <div className="font-mono-tech text-[11px] text-[#A4AD96]">
                  Vertices placed: {draftPoints.length}
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={handleCreateDrawnZone}
                    className="flex-1 rounded-lg bg-[#8BCB83] px-3 py-1.5 text-xs font-medium text-[#0F110D]"
                  >
                    Save Zone
                  </button>
                  <button
                    onClick={() => setDraftPoints([])}
                    className="rounded-lg border border-[rgba(201,212,184,0.15)] px-3 py-1.5 text-xs text-[#A4AD96]"
                  >
                    Clear
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {zones.map((z) => (
                  <motion.div
                    layout
                    key={z.table_id}
                    whileHover={{ x: 2 }}
                    onClick={() => setSelectedId(z.table_id)}
                    className={`flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2 text-xs transition ${
                      selectedId === z.table_id
                        ? "border-[#7FA8A3] bg-[#222A20]/85 text-[#F0E5C8]"
                        : "border-[rgba(201,212,184,0.1)] bg-[#0F110D]/55 text-[#A4AD96]"
                    }`}
                  >
                    <div>
                      <span className="font-mono-tech font-semibold">{z.table_id}</span>
                      <span className="ml-2 text-[11px] text-[#7F8A6A]">{z.points.length} pts</span>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteZone(z.table_id);
                      }}
                      className="rounded p-1 text-[#7F8A6A] hover:text-[#E65B52]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </motion.div>
                ))}
              </div>
            )}
          </div>

          {activeZone && !drawingMode && (
            <div className="mt-4 space-y-2 border-t border-[rgba(201,212,184,0.12)] pt-3">
              <div className="font-mono-tech text-[11px] text-[#7F8A6A]">
                Selected: {activeZone.table_id} ({activeZone.reference_width}x{activeZone.reference_height})
              </div>
              <button
                onClick={handleSaveSelected}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#7FA8A3] px-4 py-2 text-xs font-medium text-[#0F110D] hover:bg-[#93bab5]"
              >
                <Save className="h-3.5 w-3.5" />
                Save {activeZone.table_id} Zone
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
