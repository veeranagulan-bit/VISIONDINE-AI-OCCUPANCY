import { Users } from "lucide-react";
import { motion } from "framer-motion";
import { formatDurationMMSS, useSyncedDuration } from "../hooks/useServerTimer";
import type { TableLiveState } from "../types/visiondine";

function TableRow({
  table,
  serverOffsetMs,
  paused,
}: {
  table: TableLiveState;
  serverOffsetMs: number;
  paused: boolean;
}) {
  const occupied = table.status === "OCCUPIED";
  const elapsed = useSyncedDuration(
    table.occupancy_start_time,
    serverOffsetMs,
    occupied,
    paused,
    table.duration_seconds
  );

  return (
    <motion.div
      layout
      className={`rounded-xl border p-3 backdrop-blur-md transition-colors ${
        occupied
          ? "border-[#E65B52]/40 bg-[#E65B52]/[0.07]"
          : "border-[rgba(201,212,184,0.12)] bg-[#0F110D]/55"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              occupied
                ? "bg-[#E65B52] shadow-[0_0_10px_rgba(230,91,82,0.8)]"
                : "bg-[#8BCB83] shadow-[0_0_8px_rgba(139,203,131,0.5)]"
            }`}
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono-tech text-sm font-medium text-[#F0E5C8]">
                {table.table_id}
              </span>
              <span className="text-xs text-[#A4AD96]">{table.name}</span>
            </div>
            <div className="font-mono-tech text-[11px] text-[#7F8A6A]">
              {table.camera_id} · Cap {table.capacity}
              {table.pending_state && (
                <span className="ml-2 text-[#E6B66A]">
                  {table.pending_state} {Math.round(table.pending_progress * 100)}%
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="text-right">
          <div
            className={`font-mono-tech text-sm font-medium ${
              occupied ? "text-[#E65B52]" : "text-[#8BCB83]"
            }`}
          >
            {occupied ? formatDurationMMSS(elapsed) : "FREE"}
          </div>
          <div className="mt-0.5 flex items-center justify-end gap-1 font-mono-tech text-[11px] text-[#A4AD96]">
            <Users className="h-3 w-3" />
            <span>{table.person_count}</span>
          </div>
        </div>
      </div>

      {table.pending_state && (
        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[#222A20]">
          <div
            className="h-full bg-[#E6B66A] transition-all duration-200"
            style={{ width: `${Math.min(100, Math.round(table.pending_progress * 100))}%` }}
          />
        </div>
      )}
    </motion.div>
  );
}

export function TableStatusList({
  tables,
  serverOffsetMs,
  paused = false,
}: {
  tables: TableLiveState[];
  serverOffsetMs: number;
  paused?: boolean;
}) {
  return (
    <div className="vd-card flex h-full flex-col p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="font-editorial text-2xl text-[#F0E5C8]">Table Telemetry</h2>
          <p className="font-mono-tech text-[11px] text-[#7F8A6A]">
            SERVER-SYNCED INDEPENDENT TIMERS
          </p>
        </div>
        <span className="rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#151A14] px-2.5 py-1 font-mono-tech text-[11px] text-[#A4AD96]">
          {tables.length} Zones
        </span>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
        {tables.map((t) => (
          <TableRow key={t.table_id} table={t} serverOffsetMs={serverOffsetMs} paused={paused} />
        ))}
      </div>
    </div>
  );
}
