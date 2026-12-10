import { useState } from "react";
import { Edit3, MapPin, Plus, Trash2, Users } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { api } from "../services/api";
import { formatDurationMMSS, useSyncedDuration } from "../hooks/useServerTimer";
import type { NavPage, TableLiveState } from "../types/visiondine";

function TableCard({
  table,
  index,
  serverOffsetMs,
  onEdit,
  onDelete,
  onConfigureZone,
  onViewDetails,
}: {
  table: TableLiveState;
  index: number;
  serverOffsetMs: number;
  onEdit: (t: TableLiveState) => void;
  onDelete: (id: string) => void;
  onConfigureZone: () => void;
  onViewDetails: (t: TableLiveState) => void;
}) {
  const occupied = table.status === "OCCUPIED";
  const dur = useSyncedDuration(table.occupancy_start_time, serverOffsetMs, occupied);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 14, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      whileHover={{ y: -3 }}
      transition={{ delay: index * 0.04, duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className={`vd-card flex flex-col justify-between p-5 ${
        occupied ? "border-[#E65B52]/40" : "border-[#8BCB83]/25"
      }`}
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="relative flex h-2.5 w-2.5">
                {occupied && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#E65B52] opacity-60" />
                )}
                <span
                  className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
                    occupied ? "bg-[#E65B52]" : "bg-[#8BCB83]"
                  }`}
                />
              </span>
              <span className="font-mono-tech text-lg font-semibold text-[#F0E5C8]">
                {table.table_id}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 font-mono-tech text-[10px] uppercase ${
                  occupied
                    ? "bg-[#E65B52]/15 text-[#E65B52]"
                    : "bg-[#8BCB83]/15 text-[#8BCB83]"
                }`}
              >
                {table.status}
              </span>
            </div>
            <p className="mt-1 text-sm text-[#A4AD96]">{table.name}</p>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={() => onEdit(table)}
              title="Edit table"
              className="rounded-lg p-1.5 text-[#A4AD96] transition hover:bg-[#222A20] hover:text-[#F0E5C8]"
            >
              <Edit3 className="h-4 w-4" />
            </button>
            <button
              onClick={() => onDelete(table.table_id)}
              title="Delete table"
              className="rounded-lg p-1.5 text-[#A4AD96] transition hover:bg-[#E65B52]/15 hover:text-[#E65B52]"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-[rgba(201,212,184,0.1)] bg-[#0F110D]/60 p-3">
          <div>
            <div className="font-mono-tech text-[10px] uppercase text-[#7F8A6A]">Current Duration</div>
            <div
              className={`font-mono-tech mt-0.5 text-lg font-medium ${
                occupied ? "text-[#E65B52]" : "text-[#8BCB83]"
              }`}
            >
              {occupied ? formatDurationMMSS(dur) : "FREE"}
            </div>
          </div>
          <div>
            <div className="font-mono-tech text-[10px] uppercase text-[#7F8A6A]">Person Count</div>
            <div className="font-mono-tech mt-0.5 flex items-center gap-1.5 text-lg font-medium text-[#F0E5C8]">
              <Users className="h-4 w-4 text-[#7FA8A3]" />
              {table.person_count}
            </div>
          </div>
        </div>

        <div className="mt-3 space-y-1 font-mono-tech text-[11px] text-[#7F8A6A]">
          <div className="flex justify-between">
            <span>Camera:</span>
            <span className="text-[#A4AD96]">{table.camera_id}</span>
          </div>
          <div className="flex justify-between">
            <span>Last Session:</span>
            <span className="text-[#A4AD96]">
              {table.last_session_duration != null
                ? formatDurationMMSS(table.last_session_duration)
                : "None recorded"}
            </span>
          </div>
          <div className="flex justify-between">
            <span>Polygon Vertices:</span>
            <span className="text-[#A4AD96]">{table.zone_points.length} pts</span>
          </div>
        </div>
      </div>

      <div className="mt-4 flex gap-2">
        <button
          onClick={onConfigureZone}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#0F110D]/60 px-3 py-1.5 text-xs text-[#F0E5C8] transition hover:border-[#7FA8A3]"
        >
          <MapPin className="h-3.5 w-3.5 text-[#7FA8A3]" />
          Edit Zone
        </button>
        <button
          onClick={() => onViewDetails(table)}
          className="flex-1 rounded-lg bg-[#222A20]/80 px-3 py-1.5 text-xs text-[#F0E5C8] transition hover:bg-[#2b3528]"
        >
          Details
        </button>
      </div>
    </motion.div>
  );
}

export function TableManagementPage({
  tables,
  serverOffsetMs,
  onNavigate,
}: {
  tables: TableLiveState[];
  serverOffsetMs: number;
  onNavigate: (page: NavPage) => void;
}) {
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<TableLiveState | null>(null);
  const [selectedDetails, setSelectedDetails] = useState<TableLiveState | null>(null);
  const [form, setForm] = useState({ table_id: "", name: "", camera_id: "CAM-01", capacity: 4 });
  const [error, setError] = useState<string | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.createTable(form);
      setShowAdd(false);
      setForm({ table_id: "", name: "", camera_id: "CAM-01", capacity: 4 });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create table.");
    }
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setError(null);
    try {
      await api.updateTable(editing.table_id, {
        name: editing.name,
        camera_id: editing.camera_id,
        capacity: editing.capacity,
      });
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update table.");
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await api.deleteTable(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete table.");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-3xl text-[#F0E5C8]">Table Configuration & Status</h2>
          <p className="text-xs text-[#A4AD96]">
            Manage dining table metadata, camera assignments, and inspect active occupancy timers.
          </p>
        </div>
        <button
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#7FA8A3] px-4 py-2 text-xs font-medium text-[#0F110D] transition hover:bg-[#93bab5]"
        >
          <Plus className="h-4 w-4" />
          Add Table
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#E65B52]/40 bg-[#E65B52]/10 px-4 py-2 text-xs text-[#E65B52]">
          {error}
        </div>
      )}

      <AnimatePresence>
        {showAdd && (
          <motion.form
            initial={{ opacity: 0, height: 0, y: -8 }}
            animate={{ opacity: 1, height: "auto", y: 0 }}
            exit={{ opacity: 0, height: 0, y: -8 }}
            transition={{ duration: 0.25 }}
            onSubmit={handleAdd}
            className="vd-card grid grid-cols-1 gap-3 overflow-hidden p-4 sm:grid-cols-5"
          >
            <input
              required
              placeholder="Table ID (e.g. T07)"
              value={form.table_id}
              onChange={(e) => setForm({ ...form, table_id: e.target.value })}
              className="rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
            />
            <input
              placeholder="Table Name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#0F110D]/70 px-3 py-2 text-xs text-[#F0E5C8]"
            />
            <input
              placeholder="Camera ID"
              value={form.camera_id}
              onChange={(e) => setForm({ ...form, camera_id: e.target.value })}
              className="rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
            />
            <input
              type="number"
              min={1}
              max={20}
              value={form.capacity}
              onChange={(e) => setForm({ ...form, capacity: Number(e.target.value) })}
              className="rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
            />
            <button
              type="submit"
              className="rounded-lg bg-[#8BCB83] px-4 py-2 text-xs font-medium text-[#0F110D]"
            >
              Create Table
            </button>
          </motion.form>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {editing && (
          <motion.form
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            onSubmit={handleEditSave}
            className="vd-card grid grid-cols-1 gap-3 p-4 sm:grid-cols-5"
          >
            <div className="flex items-center font-mono-tech text-sm font-semibold text-[#7FA8A3]">
              Editing {editing.table_id}
            </div>
            <input
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              className="rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#0F110D]/70 px-3 py-2 text-xs text-[#F0E5C8]"
            />
            <input
              value={editing.camera_id}
              onChange={(e) => setEditing({ ...editing, camera_id: e.target.value })}
              className="rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
            />
            <input
              type="number"
              min={1}
              max={20}
              value={editing.capacity}
              onChange={(e) => setEditing({ ...editing, capacity: Number(e.target.value) })}
              className="rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#0F110D]/70 px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                className="flex-1 rounded-lg bg-[#7FA8A3] px-3 py-2 text-xs font-medium text-[#0F110D]"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-[rgba(201,212,184,0.15)] px-3 py-2 text-xs text-[#A4AD96]"
              >
                Cancel
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <AnimatePresence>
          {tables.map((t, idx) => (
            <TableCard
              key={t.table_id}
              table={t}
              index={idx}
              serverOffsetMs={serverOffsetMs}
              onEdit={setEditing}
              onDelete={handleDelete}
              onConfigureZone={() => onNavigate("zones")}
              onViewDetails={setSelectedDetails}
            />
          ))}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {selectedDetails && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="vd-card p-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-editorial text-2xl text-[#F0E5C8]">
                {selectedDetails.table_id} — {selectedDetails.name}
              </h3>
              <button
                onClick={() => setSelectedDetails(null)}
                className="font-mono-tech text-xs text-[#A4AD96] hover:text-[#F0E5C8]"
              >
                CLOSE
              </button>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 font-mono-tech text-xs sm:grid-cols-3">
              <div className="rounded-xl bg-[#0F110D]/60 p-3">
                <div className="text-[#7F8A6A]">ACTIVE SESSION ID</div>
                <div className="mt-1 text-[#F0E5C8]">
                  {selectedDetails.current_session_id || "None"}
                </div>
              </div>
              <div className="rounded-xl bg-[#0F110D]/60 p-3">
                <div className="text-[#7F8A6A]">OCCUPANCY START</div>
                <div className="mt-1 text-[#F0E5C8]">
                  {selectedDetails.occupancy_start_time
                    ? new Date(selectedDetails.occupancy_start_time).toLocaleString()
                    : "Currently Free"}
                </div>
              </div>
              <div className="rounded-xl bg-[#0F110D]/60 p-3">
                <div className="text-[#7F8A6A]">REFERENCE CALIBRATION</div>
                <div className="mt-1 text-[#F0E5C8]">
                  {selectedDetails.reference_width}x{selectedDetails.reference_height} (
                  {selectedDetails.zone_points.length} vertices)
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
