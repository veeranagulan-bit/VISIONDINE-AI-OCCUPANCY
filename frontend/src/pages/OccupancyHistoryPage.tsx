import { useCallback, useEffect, useState } from "react";
import { Download, Search } from "lucide-react";
import { api } from "../services/api";
import { formatDurationMMSS } from "../hooks/useServerTimer";
import type { OccupancySessionRecord } from "../types/visiondine";

export function OccupancyHistoryPage() {
  const [items, setItems] = useState<OccupancySessionRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState("");
  const [tableFilter, setTableFilter] = useState("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [dbConnected, setDbConnected] = useState(true);
  const [selected, setSelected] = useState<OccupancySessionRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setError(null);
    try {
      const res = await api.getHistory({
        table_id: tableFilter,
        search: search || undefined,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        page,
        page_size: 12,
      });
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.total_pages);
      setDbConnected(res.database_connected);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load history.");
    }
  }, [tableFilter, search, startDate, endDate, page]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-3xl text-[#F0E5C8]">Occupancy Session History</h2>
          <p className="text-xs text-[#A4AD96]">
            Completed dining sessions persisted in MongoDB ({total} records).
          </p>
        </div>

        <a
          href={api.getHistoryCsvUrl(tableFilter, startDate || undefined, endDate || undefined)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#7FA8A3] px-3.5 py-2 text-xs font-medium text-[#0F110D] hover:bg-[#93bab5]"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </a>
      </div>

      {/* Filters */}
      <div className="vd-card grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#7F8A6A]" />
          <input
            placeholder="Search session, table, camera..."
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            className="w-full rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#151A14] py-2 pl-9 pr-3 text-xs text-[#F0E5C8]"
          />
        </div>

        <select
          value={tableFilter}
          onChange={(e) => {
            setPage(1);
            setTableFilter(e.target.value);
          }}
          className="rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#151A14] px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
        >
          <option value="ALL">All Tables</option>
          {["T01", "T02", "T03", "T04", "T05", "T06"].map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>

        <input
          type="date"
          value={startDate}
          onChange={(e) => {
            setPage(1);
            setStartDate(e.target.value);
          }}
          className="rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#151A14] px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
        />
        <input
          type="date"
          value={endDate}
          onChange={(e) => {
            setPage(1);
            setEndDate(e.target.value);
          }}
          className="rounded-lg border border-[rgba(201,212,184,0.12)] bg-[#151A14] px-3 py-2 font-mono-tech text-xs text-[#F0E5C8]"
        />
      </div>

      {!dbConnected && (
        <div className="rounded-xl border border-[#E6B66A]/40 bg-[#E6B66A]/10 px-4 py-3 text-xs text-[#E6B66A]">
          MongoDB is offline. Historical sessions will appear once MongoDB is running and occupancy sessions complete.
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-[#E65B52]/40 bg-[#E65B52]/10 px-4 py-2 text-xs text-[#E65B52]">
          {error}
        </div>
      )}

      <div className="vd-card overflow-hidden p-4">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[rgba(201,212,184,0.12)] font-mono-tech text-[10px] uppercase text-[#7F8A6A]">
              <tr>
                <th className="py-2.5 pr-4">Session ID</th>
                <th className="py-2.5 pr-4">Table</th>
                <th className="py-2.5 pr-4">Start</th>
                <th className="py-2.5 pr-4">End</th>
                <th className="py-2.5 pr-4">Duration</th>
                <th className="py-2.5 pr-4">People</th>
                <th className="py-2.5 pr-4">Camera</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[rgba(201,212,184,0.08)] font-mono-tech">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[#7F8A6A]">
                    No completed occupancy sessions match your current filter.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr
                    key={row.session_id}
                    onClick={() => setSelected(row)}
                    className="cursor-pointer text-[#F0E5C8] transition hover:bg-[#222A20]/60"
                  >
                    <td className="py-2.5 pr-4 text-[#7FA8A3]">{row.session_id}</td>
                    <td className="py-2.5 pr-4">{row.table_id}</td>
                    <td className="py-2.5 pr-4 text-[#A4AD96]">
                      {new Date(row.start_time).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-4 text-[#A4AD96]">
                      {new Date(row.end_time).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-4 text-[#8BCB83]">
                      {formatDurationMMSS(row.duration_seconds)}
                    </td>
                    <td className="py-2.5 pr-4">{row.person_count}</td>
                    <td className="py-2.5 pr-4 text-[#7F8A6A]">{row.camera_id}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="mt-4 flex items-center justify-between border-t border-[rgba(201,212,184,0.1)] pt-3 font-mono-tech text-xs text-[#A4AD96]">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-[rgba(201,212,184,0.15)] px-3 py-1 disabled:opacity-40"
            >
              Prev
            </button>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-[rgba(201,212,184,0.15)] px-3 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {selected && (
        <div className="vd-card p-5">
          <div className="flex items-center justify-between">
            <h3 className="font-editorial text-2xl text-[#F0E5C8]">
              Session {selected.session_id}
            </h3>
            <button
              onClick={() => setSelected(null)}
              className="font-mono-tech text-xs text-[#A4AD96]"
            >
              CLOSE
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 font-mono-tech text-xs sm:grid-cols-4">
            <div className="rounded-xl bg-[#151A14] p-3">
              <div className="text-[#7F8A6A]">TABLE</div>
              <div className="mt-1 text-[#F0E5C8]">{selected.table_id}</div>
            </div>
            <div className="rounded-xl bg-[#151A14] p-3">
              <div className="text-[#7F8A6A]">DURATION</div>
              <div className="mt-1 text-[#8BCB83]">
                {formatDurationMMSS(selected.duration_seconds)} ({selected.duration_seconds}s)
              </div>
            </div>
            <div className="rounded-xl bg-[#151A14] p-3">
              <div className="text-[#7F8A6A]">PEAK GUESTS</div>
              <div className="mt-1 text-[#F0E5C8]">{selected.person_count}</div>
            </div>
            <div className="rounded-xl bg-[#151A14] p-3">
              <div className="text-[#7F8A6A]">CAMERA</div>
              <div className="mt-1 text-[#F0E5C8]">{selected.camera_id}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
