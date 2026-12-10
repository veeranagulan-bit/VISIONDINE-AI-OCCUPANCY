import { useState } from "react";
import { CheckCircle2, LayoutGrid, Percent, Users } from "lucide-react";
import { motion } from "framer-motion";
import { AnimatedCounter } from "../animations/AnimatedCounter";
import { ActivityMonitor } from "../components/ActivityMonitor";
import { LiveVideoPanel } from "../components/LiveVideoPanel";
import { TableStatusList } from "../components/TableStatusList";
import { AnalyticsPage } from "./AnalyticsPage";
import { OccupancyHistoryPage } from "./OccupancyHistoryPage";
import type { TelemetryPayload } from "../types/visiondine";

export function LiveMonitoringPage({
  telemetry,
  serverOffsetMs,
}: {
  telemetry: TelemetryPayload | null;
  serverOffsetMs: number;
}) {
  const [subTab, setSubTab] = useState<"floor" | "analytics" | "history">("floor");

  const stats = telemetry?.stats || {
    total_tables: 6,
    occupied_tables: 0,
    available_tables: 6,
    occupancy_percentage: 0,
    people_at_tables: 0,
  };
  const detections = telemetry?.detections || [];
  const tables = telemetry?.tables || [];
  const events = telemetry?.recent_events || [];

  return (
    <div className="space-y-5">
      {/* Sub-view Bar inside Live Monitoring */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-3xl text-[#F0E5C8]">Live Floor Monitoring</h2>
          <p className="text-xs text-[#A4AD96]">
            Real-time YOLO26x person tracking, independent table timers, and session telemetry.
          </p>
        </div>

        <div className="inline-flex rounded-full border border-[rgba(201,212,184,0.14)] bg-[#151A14]/80 p-0.5 font-mono-tech text-[11px] backdrop-blur-md">
          {(
            [
              { id: "floor", label: "Live Feed" },
              { id: "analytics", label: "Analytics" },
              { id: "history", label: "History" },
            ] as const
          ).map((t) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
                className={`relative rounded-full px-3.5 py-1 transition ${
                  active ? "text-[#0F110D]" : "text-[#A4AD96] hover:text-[#F0E5C8]"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="live-subtab-pill"
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-full bg-[#F0E5C8]"
                  />
                )}
                <span className="relative z-10">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {subTab === "analytics" && <AnalyticsPage />}
      {subTab === "history" && <OccupancyHistoryPage />}

      {subTab === "floor" && (
        <>
          {/* Top 4 KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: "Total Tables",
                val: stats.total_tables,
                decimals: 0,
                suffix: "",
                sub: "Primary floor zones",
                icon: LayoutGrid,
                color: "text-[#F0E5C8]",
                iconColor: "text-[#7FA8A3]",
              },
              {
                label: "Occupied Tables",
                val: stats.occupied_tables,
                decimals: 0,
                suffix: "",
                sub: `${stats.people_at_tables} guests detected`,
                icon: Users,
                color: "text-[#E65B52]",
                iconColor: "text-[#E65B52]",
              },
              {
                label: "Available Tables",
                val: stats.available_tables,
                decimals: 0,
                suffix: "",
                sub: "Ready for seating",
                icon: CheckCircle2,
                color: "text-[#8BCB83]",
                iconColor: "text-[#8BCB83]",
              },
              {
                label: "Occupancy Rate",
                val: stats.occupancy_percentage,
                decimals: 1,
                suffix: "%",
                sub: "Live table utilization",
                icon: Percent,
                color: "text-[#F0E5C8]",
                iconColor: "text-[#7FA8A3]",
              },
            ].map((card, i) => {
              const Icon = card.icon;
              return (
                <motion.div
                  key={card.label}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.05, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                  className="vd-card p-4"
                >
                  <div className="flex items-center justify-between text-[#A4AD96]">
                    <span className="font-mono-tech text-[11px] uppercase tracking-wider">
                      {card.label}
                    </span>
                    <Icon className={`h-4 w-4 ${card.iconColor}`} />
                  </div>
                  <div className="mt-2">
                    <AnimatedCounter
                      value={card.val}
                      decimals={card.decimals}
                      suffix={card.suffix}
                      className={`font-mono-tech text-3xl font-semibold ${card.color}`}
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-[#7F8A6A]">{card.sub}</p>
                </motion.div>
              );
            })}
          </div>

          {/* Live Video + Table Timers */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <div className="xl:col-span-8">
              <LiveVideoPanel
                camera={telemetry?.camera || null}
                model={telemetry?.model || null}
                tables={tables}
                detections={detections}
                serverOffsetMs={serverOffsetMs}
              />
            </div>
            <div className="xl:col-span-4">
              <TableStatusList
                tables={tables}
                serverOffsetMs={serverOffsetMs}
                paused={telemetry?.camera?.status === "paused"}
              />
            </div>
          </div>

          {/* Bottom: Live Detections + Activity Stream */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="vd-card p-4 lg:col-span-7">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h3 className="font-editorial text-xl text-[#F0E5C8]">Active Tracked Detections</h3>
                  <p className="font-mono-tech text-[10px] uppercase text-[#7F8A6A]">
                    Person class only · Foot-point coordinates
                  </p>
                </div>
                <span className="font-mono-tech text-xs text-[#7FA8A3]">
                  {detections.length} Active Track{detections.length === 1 ? "" : "s"}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[rgba(201,212,184,0.12)] font-mono-tech text-[10px] uppercase text-[#7F8A6A]">
                    <tr>
                      <th className="py-2 pr-4">Track ID</th>
                      <th className="py-2 pr-4">Assigned Table</th>
                      <th className="py-2 pr-4">Confidence</th>
                      <th className="py-2 pr-4">Foot Point</th>
                      <th className="py-2 pr-4">Persistence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(201,212,184,0.08)] font-mono-tech">
                    {detections.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-[#7F8A6A]">
                          No people currently detected in active frame.
                        </td>
                      </tr>
                    ) : (
                      detections.map((d, idx) => (
                        <tr key={`${d.track_id}-${idx}`} className="text-[#F0E5C8]">
                          <td className="py-2 pr-4 text-[#7FA8A3]">#{d.track_id}</td>
                          <td className="py-2 pr-4">
                            {d.table_id ? (
                              <span className="rounded bg-[#E65B52]/15 px-2 py-0.5 text-[#E65B52]">
                                {d.table_id}
                              </span>
                            ) : (
                              <span className="text-[#7F8A6A]">UNASSIGNED</span>
                            )}
                          </td>
                          <td className="py-2 pr-4">{(d.confidence * 100).toFixed(1)}%</td>
                          <td className="py-2 pr-4 text-[#A4AD96]">
                            ({d.foot_point[0].toFixed(0)}, {d.foot_point[1].toFixed(0)})
                          </td>
                          <td className="py-2 pr-4 text-[#8BCB83]">{d.persistence_frames}f</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-5">
              <ActivityMonitor events={events} maxItems={8} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
