import { useEffect, useState } from "react";
import {
  Camera,
  Map,
  Radar,
  Settings,
  Sparkles,
  TableProperties,
} from "lucide-react";
import { motion } from "framer-motion";
import type { NavPage, TelemetryPayload } from "../types/visiondine";

interface DashboardLayoutProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  telemetry: TelemetryPayload | null;
  wsConnected: boolean;
  backendReachable: boolean;
  onBackToHero: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{
  id: NavPage;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "live", label: "Live Monitoring", icon: Radar },
  { id: "tables", label: "Table Management", icon: TableProperties },
  { id: "zones", label: "Zone Configuration", icon: Map },
  { id: "cameras", label: "Camera Management", icon: Camera },
  { id: "settings", label: "System Settings", icon: Settings },
];

export function DashboardLayout({
  activePage,
  onNavigate,
  telemetry,
  wsConnected,
  backendReachable,
  onBackToHero,
  children,
}: DashboardLayoutProps) {
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const camera = telemetry?.camera;
  const model = telemetry?.model;

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.985 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
      className="relative z-20 flex min-h-screen flex-col text-[#F0E5C8]"
    >
      {/* Floating Centered Pill Navigation Bar (inspired by Screen Recording 235144) */}
      <header className="sticky top-0 z-30 flex justify-center px-3 pt-4 pb-2">
        <div className="flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-[rgba(201,212,184,0.14)] bg-[#151A14]/80 px-3.5 py-2 shadow-[0_20px_50px_-20px_rgba(0,0,0,0.85)] backdrop-blur-xl">
          {/* Left: Brand & Live Time/Pulse */}
          <div className="flex items-center gap-3">
            <button
              onClick={onBackToHero}
              className="font-editorial text-2xl leading-none text-[#F0E5C8] transition hover:text-[#7FA8A3]"
              title="Return to 66,000-dot animation"
            >
              VisionDine.
            </button>
            <div className="hidden items-center gap-2 rounded-full border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/70 px-2.5 py-1 font-mono-tech text-[10px] text-[#A4AD96] sm:inline-flex">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  wsConnected ? "bg-[#8BCB83]" : backendReachable ? "bg-[#E6B66A]" : "bg-[#E65B52]"
                }`}
              />
              <span>{clock.toLocaleTimeString([], { hour12: false })}</span>
              <span className="text-[#7F8A6A]">·</span>
              <span className="text-[#7FA8A3]">
                {model?.is_loaded ? model.active_model : "AI offline"}
              </span>
            </div>
          </div>

          {/* Center: Strictly ONLY the 5 Requested Options */}
          <nav className="flex flex-wrap items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.id === activePage;
              return (
                <button
                  key={item.id}
                  onClick={() => onNavigate(item.id)}
                  className={`relative flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs transition ${
                    active ? "text-[#0F110D]" : "text-[#A4AD96] hover:text-[#F0E5C8]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="top-pill-active"
                      transition={{ type: "spring", stiffness: 380, damping: 32 }}
                      className="absolute inset-0 rounded-xl bg-[#F0E5C8]"
                    />
                  )}
                  <Icon className={`relative z-10 h-3.5 w-3.5 ${active ? "text-[#0F110D]" : "text-[#7FA8A3]"}`} />
                  <span className="relative z-10 font-medium">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right: Camera status & Return to Animation */}
          <div className="flex items-center gap-2">
            <span className="hidden rounded-full border border-[rgba(201,212,184,0.12)] bg-[#0F110D]/70 px-2.5 py-1 font-mono-tech text-[10px] uppercase text-[#A4AD96] xl:inline-flex">
              {camera?.status || "standby"}
            </span>
            <button
              onClick={onBackToHero}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#7FA8A3]/40 bg-[#0F110D]/75 px-3 py-1.5 font-mono-tech text-[10px] uppercase tracking-wider text-[#7FA8A3] transition hover:border-[#F0E5C8]/60 hover:text-[#F0E5C8]"
            >
              <Sparkles className="h-3 w-3" />
              Animation
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Workspace with Smooth Reveal Transitions */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-4 lg:px-6">
        <motion.div
          key={activePage}
          initial={{ opacity: 0, y: 12, scale: 0.992 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        >
          {children}
        </motion.div>
      </main>
    </motion.div>
  );
}
