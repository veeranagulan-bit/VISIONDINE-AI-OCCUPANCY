import { useEffect, useState } from "react";
import { Cpu, RefreshCw } from "lucide-react";
import { api } from "../services/api";
import type { ModelStatus } from "../types/visiondine";

export function AIModelSettingsPage({ model }: { model: ModelStatus | null }) {
  const [modelPath, setModelPath] = useState("models/yolo26x.pt");
  const [confidence, setConfidence] = useState(0.4);
  const [iou, setIou] = useState(0.5);
  const [tracker, setTracker] = useState<"botsort.yaml" | "bytetrack.yaml">("botsort.yaml");
  const [fps, setFps] = useState(10);
  const [allowFallback, setAllowFallback] = useState(true);
  const [reloading, setReloading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!model) return;
    setModelPath(model.requested_model);
    setConfidence(model.confidence_threshold);
    setIou(model.iou_threshold);
    setTracker(model.tracker === "bytetrack.yaml" ? "bytetrack.yaml" : "botsort.yaml");
    setFps(model.inference_fps);
  }, [model]);

  const handleReload = async () => {
    setReloading(true);
    setMsg(null);
    setErr(null);
    try {
      const updated = await api.reloadModel({
        model_path: modelPath,
        confidence_threshold: confidence,
        iou_threshold: iou,
        tracker,
        inference_fps: fps,
        allow_fallback: allowFallback,
      });
      if (updated.is_loaded) {
        setMsg(`Loaded ${updated.active_model} on ${updated.device}.`);
      } else {
        setErr(updated.load_error || "Model failed to load.");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to reload model.");
    } finally {
      setReloading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-editorial text-3xl text-[#F0E5C8]">AI Model Engine & Parameters</h2>
        <p className="text-xs text-[#A4AD96]">
          Inspect real YOLO26x availability, hardware acceleration, tracking algorithm, and inference thresholds.
        </p>
      </div>

      {err && (
        <div className="rounded-xl border border-[#E65B52]/40 bg-[#E65B52]/10 px-4 py-2 text-xs text-[#E65B52]">
          {err}
        </div>
      )}
      {msg && (
        <div className="rounded-xl border border-[#8BCB83]/40 bg-[#8BCB83]/10 px-4 py-2 text-xs text-[#8BCB83]">
          {msg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Live Telemetry */}
        <div className="vd-card space-y-3 p-5 lg:col-span-5">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[#7FA8A3]" />
            <h3 className="font-editorial text-xl text-[#F0E5C8]">Engine Status</h3>
          </div>

          <div className="space-y-2 rounded-xl bg-[#151A14] p-3.5 font-mono-tech text-xs">
            <div className="flex justify-between">
              <span className="text-[#7F8A6A]">REQUESTED</span>
              <span className="text-[#F0E5C8]">{model?.requested_model || "models/yolo26x.pt"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#7F8A6A]">ACTIVE MODEL</span>
              <span className={model?.is_fallback ? "text-[#E6B66A]" : "text-[#8BCB83]"}>
                {model?.active_model || "Unavailable"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#7F8A6A]">LOAD STATE</span>
              <span className="text-[#F0E5C8]">
                {model?.is_loading ? "LOADING" : model?.is_loaded ? "READY" : "FAILED"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#7F8A6A]">HARDWARE</span>
              <span className="text-[#F0E5C8]">{model?.hardware_name || "Probing..."}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#7F8A6A]">CUDA</span>
              <span className="text-[#F0E5C8]">{model?.cuda_available ? "ENABLED" : "CPU MODE"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#7F8A6A]">ULTRALYTICS</span>
              <span className="text-[#F0E5C8]">{model?.ultralytics_version || "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#7F8A6A]">INFERENCE TIME</span>
              <span className="text-[#7FA8A3]">{model?.last_inference_ms?.toFixed(1) || "0.0"} ms</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#7F8A6A]">TOTAL DETECTED</span>
              <span className="text-[#F0E5C8]">{model?.total_detections || 0}</span>
            </div>
          </div>

          {model?.load_error && (
            <div className="rounded-xl border border-[#E65B52]/30 bg-[#E65B52]/10 p-3 text-xs text-[#E65B52]">
              {model.load_error}
            </div>
          )}
        </div>

        {/* Configuration Controls */}
        <div className="vd-card space-y-4 p-5 lg:col-span-7">
          <h3 className="font-editorial text-xl text-[#F0E5C8]">Inference & Tracker Controls</h3>

          <div className="space-y-3 text-xs">
            <div>
              <label className="font-mono-tech text-[11px] uppercase text-[#7F8A6A]">
                Model Weights Path
              </label>
              <input
                value={modelPath}
                onChange={(e) => setModelPath(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#151A14] px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <div className="flex justify-between font-mono-tech text-[11px]">
                  <span className="text-[#7F8A6A]">CONFIDENCE THRESHOLD</span>
                  <span className="text-[#F0E5C8]">{(confidence * 100).toFixed(0)}%</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={0.9}
                  step={0.05}
                  value={confidence}
                  onChange={(e) => setConfidence(Number(e.target.value))}
                  className="mt-2 w-full accent-[#7FA8A3]"
                />
              </div>

              <div>
                <div className="flex justify-between font-mono-tech text-[11px]">
                  <span className="text-[#7F8A6A]">IOU THRESHOLD</span>
                  <span className="text-[#F0E5C8]">{iou.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={0.85}
                  step={0.05}
                  value={iou}
                  onChange={(e) => setIou(Number(e.target.value))}
                  className="mt-2 w-full accent-[#7FA8A3]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="font-mono-tech text-[11px] uppercase text-[#7F8A6A]">
                  Tracking Algorithm
                </label>
                <select
                  value={tracker}
                  onChange={(e) => setTracker(e.target.value as "botsort.yaml" | "bytetrack.yaml")}
                  className="mt-1 w-full rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#151A14] px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
                >
                  <option value="botsort.yaml">BoT-SORT (botsort.yaml)</option>
                  <option value="bytetrack.yaml">ByteTrack (bytetrack.yaml)</option>
                </select>
              </div>

              <div>
                <label className="font-mono-tech text-[11px] uppercase text-[#7F8A6A]">
                  Target Inference FPS
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#151A14] px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-[#A4AD96]">
              <input
                type="checkbox"
                checked={allowFallback}
                onChange={(e) => setAllowFallback(e.target.checked)}
                className="accent-[#7FA8A3]"
              />
              Allow documented fallback if primary weights cannot load
            </label>
          </div>

          <button
            disabled={reloading}
            onClick={handleReload}
            className="inline-flex items-center gap-2 rounded-lg bg-[#7FA8A3] px-4 py-2 text-xs font-medium text-[#0F110D] hover:bg-[#93bab5] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${reloading ? "animate-spin" : ""}`} />
            {reloading ? "Initializing Model..." : "Initialize / Reload Model"}
          </button>
        </div>
      </div>
    </div>
  );
}
