import { AnimatePresence, motion } from "framer-motion";
import { Activity } from "lucide-react";
import type { ActivityEvent } from "../types/visiondine";

export function ActivityMonitor({
  events,
  maxItems = 12,
}: {
  events: ActivityEvent[];
  maxItems?: number;
}) {
  const visible = events.slice(0, maxItems);

  const badgeColor = (category: ActivityEvent["category"]) => {
    switch (category) {
      case "occupancy":
        return "text-[#E6B66A] border-[#E6B66A]/30 bg-[#E6B66A]/10";
      case "detection":
        return "text-[#7FA8A3] border-[#7FA8A3]/30 bg-[#7FA8A3]/10";
      case "camera":
        return "text-[#8BCB83] border-[#8BCB83]/30 bg-[#8BCB83]/10";
      case "model":
        return "text-[#F0E5C8] border-[rgba(201,212,184,0.2)] bg-[#222A20]";
      default:
        return "text-[#A4AD96] border-[rgba(201,212,184,0.15)] bg-[#151A14]";
    }
  };

  return (
    <div className="vd-card flex flex-col p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[#7FA8A3]" />
          <h3 className="font-editorial text-xl text-[#F0E5C8]">AI Activity Monitor</h3>
        </div>
        <span className="font-mono-tech text-[10px] uppercase tracking-wider text-[#7F8A6A]">
          Live Event Stream
        </span>
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[rgba(201,212,184,0.12)] py-8 text-xs text-[#7F8A6A]">
          Waiting for detection and occupancy events...
        </div>
      ) : (
        <div className="space-y-2 overflow-y-auto pr-1">
          <AnimatePresence initial={false}>
            {visible.map((evt) => {
              const dt = new Date(evt.timestamp);
              const timeLabel = Number.isNaN(dt.getTime())
                ? "--:--:--"
                : dt.toLocaleTimeString([], { hour12: false });
              return (
                <motion.div
                  key={evt.event_id}
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.22 }}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[rgba(201,212,184,0.09)] bg-[#0F110D]/55 px-3 py-2 text-xs backdrop-blur-md"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="font-mono-tech text-[11px] text-[#7F8A6A]">{timeLabel}</span>
                    <span
                      className={`rounded-md border px-1.5 py-0.5 font-mono-tech text-[9px] uppercase ${badgeColor(
                        evt.category
                      )}`}
                    >
                      {evt.category}
                    </span>
                    <span className="truncate text-[#F0E5C8]">{evt.description}</span>
                  </div>
                  <span className="shrink-0 font-mono-tech text-[10px] text-[#7F8A6A]">
                    {evt.table_id || evt.camera_id}
                  </span>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
