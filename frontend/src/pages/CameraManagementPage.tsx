import { useCallback, useEffect, useState } from "react";
import { Loader2, Play, Plus, Shield, Trash2, Wifi } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { api } from "../services/api";
import type { CameraRecord } from "../types/visiondine";

export function CameraManagementPage() {
  const [cameras, setCameras] = useState<CameraRecord[]>([]);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    camera_id: "",
    name: "",
    source_type: "rtsp" as "rtsp" | "webcam" | "video",
    rtsp_url: "",
    webcam_index: 0,
    assigned_tables: "T01,T02,T03,T04,T05,T06",
  });
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadCameras = useCallback(async () => {
    try {
      const res = await api.getCameras();
      setCameras(res.cameras);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load cameras.");
    }
  }, []);

  useEffect(() => {
    loadCameras();
  }, [loadCameras]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await api.saveCamera({
        camera_id: form.camera_id,
        name: form.name,
        source_type: form.source_type,
        rtsp_url: form.rtsp_url || undefined,
        webcam_index: form.webcam_index,
        assigned_tables: form.assigned_tables
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setMessage(`Camera ${form.camera_id.toUpperCase()} saved with credential masking.`);
      setForm({
        camera_id: "",
        name: "",
        source_type: "rtsp",
        rtsp_url: "",
        webcam_index: 0,
        assigned_tables: "T01,T02,T03,T04,T05,T06",
      });
      await loadCameras();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save camera.");
    }
  };

  const handleTest = async (id: string) => {
    setError(null);
    setMessage(null);
    setTestingId(id);
    try {
      const res = await api.testCamera(id);
      if (res.ok) setMessage(`${id} connection verified (${res.resolution}).`);
      else setError(`${id} probe failed: ${res.error}`);
      await loadCameras();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection test failed.");
    } finally {
      setTestingId(null);
    }
  };

  const handleActivate = async (cam: CameraRecord) => {
    setError(null);
    setMessage(null);
    try {
      await api.startCamera({
        camera_id: cam.camera_id,
        source_type: cam.source_type,
        webcam_index: cam.webcam_index,
      });
      setMessage(`Activated stream for ${cam.camera_id}.`);
      await loadCameras();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start camera.");
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await api.deleteCamera(id);
      await loadCameras();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete camera.");
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-editorial text-3xl text-[#F0E5C8]">CCTV Camera Management</h2>
        <p className="text-xs text-[#A4AD96]">
          Configure RTSP streams, webcams, and zone assignments. Credentials are masked in all API responses and logs.
        </p>
      </div>

      <AnimatePresence>
        {error && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="rounded-xl border border-[#E65B52]/40 bg-[#E65B52]/10 px-4 py-2 text-xs text-[#E65B52]"
          >
            {error}
          </motion.div>
        )}
        {message && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="rounded-xl border border-[#8BCB83]/40 bg-[#8BCB83]/10 px-4 py-2 text-xs text-[#8BCB83]"
          >
            {message}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add Camera Form */}
      <form onSubmit={handleSave} className="vd-card grid grid-cols-1 gap-3 p-4 md:grid-cols-6">
        <input
          required
          placeholder="Camera ID (CAM-02)"
          value={form.camera_id}
          onChange={(e) => setForm({ ...form, camera_id: e.target.value })}
          className="rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
        />
        <input
          required
          placeholder="Camera Name"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          className="rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/70 px-3 py-2 text-xs text-[#F0E5C8]"
        />
        <select
          value={form.source_type}
          onChange={(e) =>
            setForm({ ...form, source_type: e.target.value as "rtsp" | "webcam" | "video" })
          }
          className="rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
        >
          <option value="rtsp">RTSP Stream</option>
          <option value="webcam">Local Webcam</option>
          <option value="video">MP4 File</option>
        </select>

        {form.source_type === "webcam" ? (
          <input
            type="number"
            min={0}
            value={form.webcam_index}
            onChange={(e) => setForm({ ...form, webcam_index: Number(e.target.value) })}
            className="rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8] md:col-span-2"
          />
        ) : (
          <input
            placeholder="rtsp://user:pass@ip:554/stream"
            value={form.rtsp_url}
            onChange={(e) => setForm({ ...form, rtsp_url: e.target.value })}
            className="rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8] md:col-span-2"
          />
        )}

        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#7FA8A3] px-4 py-2 text-xs font-medium text-[#0F110D] transition hover:bg-[#93bab5]"
        >
          <Plus className="h-4 w-4" />
          Add Camera
        </button>
      </form>

      {/* Camera Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <AnimatePresence>
          {cameras.map((cam, idx) => (
            <motion.div
              key={cam.camera_id}
              layout
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96 }}
              whileHover={{ y: -2 }}
              transition={{ delay: idx * 0.05, duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="vd-card p-5"
            >
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-2.5 w-2.5">
                      {cam.status === "connected" && (
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#8BCB83] opacity-60" />
                      )}
                      <span
                        className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
                          cam.status === "connected"
                            ? "bg-[#8BCB83]"
                            : cam.status === "error"
                            ? "bg-[#E65B52]"
                            : "bg-[#7F8A6A]"
                        }`}
                      />
                    </span>
                    <span className="font-mono-tech text-base font-semibold text-[#F0E5C8]">
                      {cam.camera_id}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono-tech text-[10px] uppercase ${
                        cam.status === "connected"
                          ? "bg-[#8BCB83]/15 text-[#8BCB83]"
                          : cam.status === "error"
                          ? "bg-[#E65B52]/15 text-[#E65B52]"
                          : "bg-[#7F8A6A]/15 text-[#A4AD96]"
                      }`}
                    >
                      {cam.status}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[#A4AD96]">{cam.name}</p>
                </div>
                <button
                  onClick={() => handleDelete(cam.camera_id)}
                  title={`Delete ${cam.camera_id}`}
                  className="rounded-lg p-1.5 text-[#7F8A6A] hover:bg-[#E65B52]/15 hover:text-[#E65B52]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-1.5 rounded-xl bg-[#0F110D]/60 p-3 font-mono-tech text-[11px]">
                <div className="flex justify-between">
                  <span className="text-[#7F8A6A]">SOURCE TYPE</span>
                  <span className="text-[#F0E5C8]">{cam.source_type.toUpperCase()}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#7F8A6A]">MASKED ENDPOINT</span>
                  <span className="flex items-center gap-1 truncate text-[#A4AD96]">
                    <Shield className="h-3 w-3 text-[#7FA8A3]" />
                    {cam.masked_url ||
                      (cam.source_type === "webcam" ? `webcam:${cam.webcam_index}` : "Local Upload")}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#7F8A6A]">RESOLUTION / FPS</span>
                  <span className="text-[#F0E5C8]">
                    {cam.resolution} · {cam.fps.toFixed(1)} FPS
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#7F8A6A]">ZONES</span>
                  <span className="text-[#7FA8A3]">
                    {cam.assigned_tables?.join(", ") || "None"}
                  </span>
                </div>
              </div>

              {cam.last_error && (
                <p className="mt-2 text-xs text-[#E65B52]">{cam.last_error}</p>
              )}

              <div className="mt-4 flex gap-2">
                <button
                  disabled={testingId === cam.camera_id}
                  onClick={() => handleTest(cam.camera_id)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#0F110D]/60 px-3 py-1.5 text-xs text-[#F0E5C8] transition hover:border-[#7FA8A3]"
                >
                  {testingId === cam.camera_id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#7FA8A3]" />
                  ) : (
                    <Wifi className="h-3.5 w-3.5 text-[#7FA8A3]" />
                  )}
                  Test Connection
                </button>
                <button
                  onClick={() => handleActivate(cam)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#222A20]/80 px-3 py-1.5 text-xs text-[#F0E5C8] transition hover:bg-[#2d382a]"
                >
                  <Play className="h-3.5 w-3.5 text-[#8BCB83]" />
                  Activate Stream
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
