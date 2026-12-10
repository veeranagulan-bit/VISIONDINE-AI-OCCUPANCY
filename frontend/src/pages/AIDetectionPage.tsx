import { Cpu, Eye, ShieldCheck } from "lucide-react";
import { ActivityMonitor } from "../components/ActivityMonitor";
import type { TelemetryPayload } from "../types/visiondine";

export function AIDetectionPage({ telemetry }: { telemetry: TelemetryPayload | null }) {
  const model = telemetry?.model;
  const detections = telemetry?.detections || [];
  const events = telemetry?.recent_events || [];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="vd-card p-4">
          <div className="font-mono-tech text-[11px] uppercase text-[#7F8A6A]">Active Vision Model</div>
          <div className="font-mono-tech mt-2 truncate text-lg font-medium text-[#F0E5C8]">
            {model?.active_model || "Not Loaded"}
          </div>
          <div className="mt-1 text-xs text-[#A4AD96]">
            {model?.is_fallback ? "Fallback active" : "Primary requested: " + (model?.requested_model || "yolo26x.pt")}
          </div>
        </div>

        <div className="vd-card p-4">
          <div className="font-mono-tech text-[11px] uppercase text-[#7F8A6A]">Tracker & Confidence</div>
          <div className="font-mono-tech mt-2 text-lg font-medium text-[#7FA8A3]">
            {model?.tracker || "botsort.yaml"}
          </div>
          <div className="mt-1 font-mono-tech text-xs text-[#A4AD96]">
            Conf ≥ {((model?.confidence_threshold || 0.4) * 100).toFixed(0)}% · IoU {model?.iou_threshold || 0.5}
          </div>
        </div>

        <div className="vd-card p-4">
          <div className="font-mono-tech text-[11px] uppercase text-[#7F8A6A]">Inference Performance</div>
          <div className="font-mono-tech mt-2 text-lg font-medium text-[#F0E5C8]">
            {model?.last_inference_ms?.toFixed(1) || "0.0"} ms
          </div>
          <div className="mt-1 font-mono-tech text-xs text-[#A4AD96]">
            Target {model?.inference_fps || 10} FPS · Total {model?.total_detections || 0} detections
          </div>
        </div>

        <div className="vd-card p-4">
          <div className="font-mono-tech text-[11px] uppercase text-[#7F8A6A]">Privacy Guardrail</div>
          <div className="mt-2 flex items-center gap-2 font-mono-tech text-sm font-medium text-[#8BCB83]">
            <ShieldCheck className="h-4 w-4" />
            PERSON CLASS ONLY
          </div>
          <div className="mt-1 text-xs text-[#A4AD96]">Facial recognition & PII disabled</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="vd-card p-4 xl:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-[#7FA8A3]" />
              <h3 className="font-editorial text-2xl text-[#F0E5C8]">Live Detection Vectors</h3>
            </div>
            <span className="font-mono-tech text-xs text-[#A4AD96]">
              {detections.length} Active People
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[rgba(201,212,184,0.12)] font-mono-tech text-[10px] uppercase text-[#7F8A6A]">
                <tr>
                  <th className="py-2 pr-3">Track ID</th>
                  <th className="py-2 pr-3">Confidence</th>
                  <th className="py-2 pr-3">BBox [x1, y1, x2, y2]</th>
                  <th className="py-2 pr-3">Foot Point</th>
                  <th className="py-2 pr-3">Zone</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[rgba(201,212,184,0.08)] font-mono-tech">
                {detections.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#7F8A6A]">
                      Start a CCTV video, webcam, or RTSP stream to inspect real-time detections.
                    </td>
                  </tr>
                ) : (
                  detections.map((d, i) => (
                    <tr key={`${d.track_id}-${i}`} className="text-[#F0E5C8]">
                      <td className="py-2 pr-3 text-[#7FA8A3]">#{d.track_id}</td>
                      <td className="py-2 pr-3">{(d.confidence * 100).toFixed(1)}%</td>
                      <td className="py-2 pr-3 text-[#A4AD96]">
                        [{d.bbox.map((v) => Math.round(v)).join(", ")}]
                      </td>
                      <td className="py-2 pr-3 text-[#A4AD96]">
                        ({Math.round(d.foot_point[0])}, {Math.round(d.foot_point[1])})
                      </td>
                      <td className="py-2 pr-3">
                        {d.table_id ? (
                          <span className="rounded bg-[#E65B52]/15 px-2 py-0.5 text-[#E65B52]">
                            {d.table_id}
                          </span>
                        ) : (
                          <span className="text-[#7F8A6A]">Walkway</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-5">
          <ActivityMonitor events={events} maxItems={20} />
        </div>
      </div>

      {model?.load_error && (
        <div className="vd-card flex items-start gap-3 border-[#E6B66A]/40 p-4 text-xs text-[#E6B66A]">
          <Cpu className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="font-mono-tech uppercase">Model Compatibility Notice</div>
            <p className="mt-1 text-[#F0E5C8]/90">{model.load_error}</p>
          </div>
        </div>
      )}
    </div>
  );
}
