import { Activity, CheckCircle2, Cpu, Database, LayoutGrid, Percent, Users, Video } from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Cell } from "recharts";
import { AnimatedCounter } from "../animations/AnimatedCounter";
import { ActivityMonitor } from "../components/ActivityMonitor";
import { LiveVideoPanel } from "../components/LiveVideoPanel";
import { TableStatusList } from "../components/TableStatusList";
import type { TelemetryPayload } from "../types/visiondine";

interface OverviewPageProps {
  telemetry: TelemetryPayload | null;
  wsConnected: boolean;
  backendReachable: boolean;
  serverOffsetMs: number;
}

export function OverviewPage({
  telemetry,
  wsConnected,
  backendReachable,
  serverOffsetMs,
}: OverviewPageProps) {
  const stats = telemetry?.stats || {
    total_tables: 6,
    occupied_tables: 0,
    available_tables: 6,
    occupancy_percentage: 0,
    people_at_tables: 0,
  };
  const tables = telemetry?.tables || [];
  const camera = telemetry?.camera || null;
  const model = telemetry?.model || null;
  const detections = telemetry?.detections || [];
  const events = telemetry?.recent_events || [];

  const chartData = tables.map((t) => ({
    table_id: t.table_id,
    people: t.person_count,
    duration_min: Number((t.duration_seconds / 60).toFixed(2)),
    occupied: t.status === "OCCUPIED",
  }));

  return (
    <div className="space-y-5">
      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="vd-card p-4">
          <div className="flex items-center justify-between text-[#A4AD96]">
            <span className="font-mono-tech text-[11px] uppercase tracking-wider">Total Tables</span>
            <LayoutGrid className="h-4 w-4 text-[#7FA8A3]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <AnimatedCounter
              value={stats.total_tables}
              className="font-mono-tech text-3xl font-semibold text-[#F0E5C8]"
            />
            <span className="font-mono-tech text-xs text-[#7F8A6A]">CONFIGURED</span>
          </div>
          <p className="mt-2 text-xs text-[#7F8A6A]">Primary dining zones monitored</p>
        </div>

        <div className="vd-card p-4">
          <div className="flex items-center justify-between text-[#A4AD96]">
            <span className="font-mono-tech text-[11px] uppercase tracking-wider">Occupied Tables</span>
            <Users className="h-4 w-4 text-[#E65B52]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <AnimatedCounter
              value={stats.occupied_tables}
              className="font-mono-tech text-3xl font-semibold text-[#E65B52]"
            />
            <span className="font-mono-tech text-xs text-[#A4AD96]">
              {stats.people_at_tables} GUESTS
            </span>
          </div>
          <p className="mt-2 text-xs text-[#7F8A6A]">Confirmed via tracking persistence</p>
        </div>

        <div className="vd-card p-4">
          <div className="flex items-center justify-between text-[#A4AD96]">
            <span className="font-mono-tech text-[11px] uppercase tracking-wider">Available Tables</span>
            <CheckCircle2 className="h-4 w-4 text-[#8BCB83]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <AnimatedCounter
              value={stats.available_tables}
              className="font-mono-tech text-3xl font-semibold text-[#8BCB83]"
            />
            <span className="font-mono-tech text-xs text-[#7F8A6A]">READY</span>
          </div>
          <p className="mt-2 text-xs text-[#7F8A6A]">Cleared beyond release threshold</p>
        </div>

        <div className="vd-card p-4">
          <div className="flex items-center justify-between text-[#A4AD96]">
            <span className="font-mono-tech text-[11px] uppercase tracking-wider">Occupancy Rate</span>
            <Percent className="h-4 w-4 text-[#7FA8A3]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <AnimatedCounter
              value={stats.occupancy_percentage}
              decimals={1}
              suffix="%"
              className="font-mono-tech text-3xl font-semibold text-[#F0E5C8]"
            />
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#222A20]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#8BCB83] via-[#7FA8A3] to-[#E65B52] transition-all duration-500"
              style={{ width: `${Math.min(100, stats.occupancy_percentage)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Main Split: Live CCTV Left + Table Telemetry Right */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <LiveVideoPanel
            camera={camera}
            model={model}
            tables={tables}
            detections={detections}
            serverOffsetMs={serverOffsetMs}
          />
        </div>
        <div className="xl:col-span-4">
          <TableStatusList tables={tables} serverOffsetMs={serverOffsetMs} />
        </div>
      </div>

      {/* Bottom Row: Activity Timeline, Live Zone Load Chart, System Health */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <ActivityMonitor events={events} maxItems={8} />
        </div>

        <div className="vd-card flex flex-col p-4 lg:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-editorial text-xl text-[#F0E5C8]">Live Zone Occupancy</h3>
            <span className="font-mono-tech text-[10px] uppercase text-[#7F8A6A]">
              Persons / Table
            </span>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <XAxis
                  dataKey="table_id"
                  stroke="#7F8A6A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  stroke="#7F8A6A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  cursor={{ fill: "rgba(127, 168, 163, 0.08)" }}
                  contentStyle={{
                    backgroundColor: "#151A14",
                    borderColor: "rgba(201, 212, 184, 0.16)",
                    borderRadius: "10px",
                    color: "#F0E5C8",
                    fontSize: "12px",
                  }}
                />
                <Bar dataKey="people" radius={[6, 6, 0, 0]}>
                  {chartData.map((entry) => (
                    <Cell
                      key={entry.table_id}
                      fill={entry.occupied ? "#E65B52" : "#8BCB83"}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="vd-card flex flex-col justify-between p-4 lg:col-span-3">
          <div>
            <h3 className="font-editorial text-xl text-[#F0E5C8]">System Health</h3>
            <p className="font-mono-tech text-[10px] uppercase text-[#7F8A6A]">
              Live Service Telemetry
            </p>

            <div className="mt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[#A4AD96]">
                  <Activity className="h-3.5 w-3.5 text-[#7FA8A3]" />
                  WebSocket & API
                </span>
                <span
                  className={`font-mono-tech text-[11px] ${
                    wsConnected ? "text-[#8BCB83]" : backendReachable ? "text-[#E6B66A]" : "text-[#E65B52]"
                  }`}
                >
                  {wsConnected ? "LIVE" : backendReachable ? "RECONNECTING" : "OFFLINE"}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[#A4AD96]">
                  <Database className="h-3.5 w-3.5 text-[#7FA8A3]" />
                  MongoDB Store
                </span>
                <span
                  className={`font-mono-tech text-[11px] ${
                    telemetry?.database_connected ? "text-[#8BCB83]" : "text-[#E6B66A]"
                  }`}
                >
                  {telemetry?.database_connected ? "CONNECTED" : "OFFLINE"}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[#A4AD96]">
                  <Cpu className="h-3.5 w-3.5 text-[#7FA8A3]" />
                  AI Model
                </span>
                <span
                  className={`truncate pl-2 font-mono-tech text-[11px] ${
                    model?.is_loaded ? (model.is_fallback ? "text-[#E6B66A]" : "text-[#8BCB83]") : "text-[#E65B52]"
                  }`}
                >
                  {model?.is_loaded ? model.active_model : "UNLOADED"}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[#A4AD96]">
                  <Video className="h-3.5 w-3.5 text-[#7FA8A3]" />
                  Camera Feed
                </span>
                <span
                  className={`font-mono-tech text-[11px] uppercase ${
                    camera?.status === "connected" ? "text-[#8BCB83]" : "text-[#A4AD96]"
                  }`}
                >
                  {camera?.status || "STANDBY"}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-[rgba(201,212,184,0.12)] bg-[#151A14] p-3 font-mono-tech text-[11px] text-[#A4AD96]">
            <div>Device: {model?.hardware_name || "Detecting..."}</div>
            <div className="mt-0.5">
              Inference: {model?.last_inference_ms?.toFixed(1) || "0.0"} ms · Tracker: {model?.tracker || "botsort"}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
