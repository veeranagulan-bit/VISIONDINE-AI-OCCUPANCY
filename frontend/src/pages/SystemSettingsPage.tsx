import { useEffect, useState } from "react";
import { Save, ShieldCheck } from "lucide-react";
import { api } from "../services/api";
import { AIModelSettingsPage } from "./AIModelSettingsPage";
import type { ModelStatus, RuntimeSettings } from "../types/visiondine";

export function SystemSettingsPage({ model }: { model?: ModelStatus | null }) {
  const [settings, setSettings] = useState<RuntimeSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSettings()
      .then(setSettings)
      .catch((e) => setErr(e instanceof Error ? e.message : "Failed to load settings."));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setMsg(null);
    setErr(null);
    try {
      const updated = await api.updateSettings(settings);
      setSettings(updated);
      setMsg("System settings persisted and applied to live pipeline.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to update settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-editorial text-3xl text-[#F0E5C8]">System & AI Engine Settings</h2>
        <p className="text-xs text-[#A4AD96]">
          Configure occupancy state-machine hysteresis, privacy policies, and YOLO26x model parameters.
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

      {!settings ? (
        <div className="vd-card p-6 text-xs text-[#A4AD96]">Loading system configuration...</div>
      ) : (
        <form onSubmit={handleSave} className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="vd-card space-y-4 p-5 lg:col-span-7">
            <h3 className="font-editorial text-xl text-[#F0E5C8]">Occupancy State Machine</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="font-mono-tech text-[11px] uppercase text-[#7F8A6A]">
                  Confirmation Delay (sec)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={30}
                  value={settings.occupancy_confirm_seconds}
                  onChange={(e) =>
                    setSettings({ ...settings, occupancy_confirm_seconds: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
                />
              </div>

              <div>
                <label className="font-mono-tech text-[11px] uppercase text-[#7F8A6A]">
                  Release Delay (sec)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={60}
                  value={settings.occupancy_release_seconds}
                  onChange={(e) =>
                    setSettings({ ...settings, occupancy_release_seconds: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
                />
              </div>

              <div>
                <label className="font-mono-tech text-[11px] uppercase text-[#7F8A6A]">
                  Min Track Persistence (frames)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={settings.min_track_persistence_frames}
                  onChange={(e) =>
                    setSettings({ ...settings, min_track_persistence_frames: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
                />
              </div>

              <div>
                <label className="font-mono-tech text-[11px] uppercase text-[#7F8A6A]">
                  Upload Retention (hours)
                </label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={settings.retention_hours}
                  onChange={(e) =>
                    setSettings({ ...settings, retention_hours: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
                />
              </div>
            </div>

            <div className="space-y-2 pt-2 text-xs text-[#A4AD96]">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settings.show_track_ids}
                  onChange={(e) => setSettings({ ...settings, show_track_ids: e.target.checked })}
                  className="accent-[#7FA8A3]"
                />
                Display tracking IDs on live video overlay
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settings.show_confidence_overlay}
                  onChange={(e) =>
                    setSettings({ ...settings, show_confidence_overlay: e.target.checked })
                  }
                  className="accent-[#7FA8A3]"
                />
                Display detection confidence values on bounding boxes
              </label>
            </div>

            <button
              disabled={saving}
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg bg-[#7FA8A3] px-4 py-2 text-xs font-medium text-[#0F110D] hover:bg-[#93bab5]"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "Saving..." : "Save System Settings"}
            </button>
          </div>

          <div className="vd-card space-y-3 p-5 lg:col-span-5">
            <div className="flex items-center gap-2 text-[#8BCB83]">
              <ShieldCheck className="h-5 w-5" />
              <h3 className="font-editorial text-xl text-[#F0E5C8]">Privacy & Security</h3>
            </div>
            <ul className="space-y-2 text-xs text-[#A4AD96]">
              <li>• Strict person-class detection only (COCO class 0); zero facial recognition.</li>
              <li>• Ephemeral tracking IDs exist only in memory during active frames.</li>
              <li>• RTSP passwords are masked in logs, database projections, and API outputs.</li>
              <li>• Uploaded test footage expires automatically after {settings.retention_hours} hours.</li>
              <li>• Raw processed CCTV video frames are not archived to disk.</li>
            </ul>
          </div>
        </form>
      )}

      {model !== undefined && <AIModelSettingsPage model={model} />}
    </div>
  );
}
