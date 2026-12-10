import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../services/api";
import { formatDurationMMSS } from "../hooks/useServerTimer";
import type { AnalyticsResponse } from "../types/visiondine";

const tooltipStyle = {
  backgroundColor: "#151A14",
  borderColor: "rgba(201, 212, 184, 0.16)",
  borderRadius: "10px",
  color: "#F0E5C8",
  fontSize: "12px",
};

export function AnalyticsPage() {
  const [range, setRange] = useState<"today" | "7d" | "30d" | "custom">("7d");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAnalytics(
        range,
        range === "custom" ? startDate : undefined,
        range === "custom" ? endDate : undefined
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics.");
    } finally {
      setLoading(false);
    }
  }, [range, startDate, endDate]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const summary = data?.summary;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-3xl text-[#F0E5C8]">Occupancy Analytics & Reports</h2>
          <p className="text-xs text-[#A4AD96]">
            Metrics computed strictly from completed MongoDB occupancy sessions. No fabricated historical data.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(["today", "7d", "30d", "custom"] as const).map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={`rounded-lg border px-3 py-1.5 font-mono-tech text-xs uppercase transition ${
                range === r
                  ? "border-[#7FA8A3] bg-[#222A20] text-[#F0E5C8]"
                  : "border-[rgba(201,212,184,0.12)] bg-[#151A14] text-[#7F8A6A]"
              }`}
            >
              {r === "today" ? "Today" : r === "7d" ? "Last 7 Days" : r === "30d" ? "Last 30 Days" : "Custom"}
            </button>
          ))}

          <a
            href={api.getAnalyticsCsvUrl(
              range,
              range === "custom" ? startDate : undefined,
              range === "custom" ? endDate : undefined
            )}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#7FA8A3] px-3 py-1.5 text-xs font-medium text-[#0F110D] hover:bg-[#93bab5]"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </a>
        </div>
      </div>

      {range === "custom" && (
        <div className="vd-card flex flex-wrap items-center gap-3 p-4">
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#151A14] px-3 py-1.5 font-mono-tech text-xs text-[#F0E5C8]"
          />
          <span className="text-xs text-[#7F8A6A]">to</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="rounded-lg border border-[rgba(201,212,184,0.15)] bg-[#151A14] px-3 py-1.5 font-mono-tech text-xs text-[#F0E5C8]"
          />
          <button
            onClick={loadAnalytics}
            className="rounded-lg bg-[#222A20] px-3 py-1.5 text-xs text-[#F0E5C8]"
          >
            Apply Range
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-[#E65B52]/40 bg-[#E65B52]/10 px-4 py-2 text-xs text-[#E65B52]">
          {error}
        </div>
      )}

      {data && !data.database_connected && (
        <div className="rounded-xl border border-[#E6B66A]/40 bg-[#E6B66A]/10 px-4 py-3 text-xs text-[#E6B66A]">
          MongoDB is currently offline. Connect MongoDB to store and analyze completed occupancy sessions.
        </div>
      )}

      {/* KPI Metrics */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        {[
          { label: "Total Sessions", value: summary?.total_sessions ?? 0 },
          {
            label: "Avg Duration",
            value: summary ? formatDurationMMSS(summary.avg_duration_seconds) : "00:00",
          },
          { label: "Peak Occupancy", value: `${summary?.peak_occupancy ?? 0} tables` },
          { label: "Most Occupied", value: summary?.most_occupied_table || "—" },
          { label: "Least Occupied", value: summary?.least_occupied_table || "—" },
          { label: "Avg Turnover", value: `${summary?.avg_table_turnover ?? 0}x` },
        ].map((item) => (
          <div key={item.label} className="vd-card p-4">
            <div className="font-mono-tech text-[10px] uppercase text-[#7F8A6A]">{item.label}</div>
            <div className="font-mono-tech mt-2 text-xl font-semibold text-[#F0E5C8]">
              {loading ? "..." : item.value}
            </div>
          </div>
        ))}
      </div>

      {/* 5 Analytics Charts */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="vd-card p-4">
          <h3 className="font-editorial text-xl text-[#F0E5C8]">1. Occupancy Trend</h3>
          <p className="mb-3 font-mono-tech text-[10px] uppercase text-[#7F8A6A]">
            Daily Completed Sessions & Occupied Minutes
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data?.occupancy_trend || []}>
                <CartesianGrid stroke="rgba(201,212,184,0.08)" strokeDasharray="3 3" />
                <XAxis dataKey="date" stroke="#7F8A6A" fontSize={11} />
                <YAxis stroke="#7F8A6A" fontSize={11} />
                <Tooltip contentStyle={tooltipStyle} />
                <Line type="monotone" dataKey="sessions" stroke="#7FA8A3" strokeWidth={2} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="occupied_minutes" stroke="#E6B66A" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="vd-card p-4">
          <h3 className="font-editorial text-xl text-[#F0E5C8]">2. Table Utilization (%)</h3>
          <p className="mb-3 font-mono-tech text-[10px] uppercase text-[#7F8A6A]">
            Percentage of Window Occupied
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.table_utilization || []}>
                <CartesianGrid stroke="rgba(201,212,184,0.08)" strokeDasharray="3 3" />
                <XAxis dataKey="table_id" stroke="#7F8A6A" fontSize={11} />
                <YAxis stroke="#7F8A6A" fontSize={11} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="utilization_pct" fill="#7FA8A3" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="vd-card p-4">
          <h3 className="font-editorial text-xl text-[#F0E5C8]">3. Free vs Occupied Distribution</h3>
          <p className="mb-3 font-mono-tech text-[10px] uppercase text-[#7F8A6A]">
            Real-Time Floor Snapshot
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data?.free_vs_occupied || []}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={52}
                  outerRadius={82}
                  paddingAngle={4}
                >
                  {(data?.free_vs_occupied || []).map((entry) => (
                    <Cell
                      key={entry.name}
                      fill={entry.name === "Occupied" ? "#E65B52" : "#8BCB83"}
                    />
                  ))}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="vd-card p-4">
          <h3 className="font-editorial text-xl text-[#F0E5C8]">4. Hourly Occupancy</h3>
          <p className="mb-3 font-mono-tech text-[10px] uppercase text-[#7F8A6A]">
            Sessions by Hour of Day (UTC)
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.hourly_occupancy || []}>
                <CartesianGrid stroke="rgba(201,212,184,0.08)" strokeDasharray="3 3" />
                <XAxis dataKey="hour" stroke="#7F8A6A" fontSize={10} interval={2} />
                <YAxis allowDecimals={false} stroke="#7F8A6A" fontSize={11} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="sessions" fill="#8BCB83" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="vd-card p-4 lg:col-span-2">
          <h3 className="font-editorial text-xl text-[#F0E5C8]">5. Table Duration Comparison</h3>
          <p className="mb-3 font-mono-tech text-[10px] uppercase text-[#7F8A6A]">
            Total & Average Occupied Seconds per Table
          </p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.table_utilization || []}>
                <CartesianGrid stroke="rgba(201,212,184,0.08)" strokeDasharray="3 3" />
                <XAxis dataKey="table_id" stroke="#7F8A6A" fontSize={11} />
                <YAxis stroke="#7F8A6A" fontSize={11} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="total_duration_seconds" name="Total Seconds" fill="#E65B52" radius={[6, 6, 0, 0]} />
                <Bar dataKey="avg_duration_seconds" name="Avg Seconds" fill="#E6B66A" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
