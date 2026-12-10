import { useCallback, useState } from "react";
import { MotionConfig } from "framer-motion";
import { SpatialDotsScene } from "./animations/SpatialDotsScene";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { useVisionDineSocket } from "./hooks/useVisionDineSocket";
import { DashboardLayout } from "./layouts/DashboardLayout";
import { CameraManagementPage } from "./pages/CameraManagementPage";
import { LiveMonitoringPage } from "./pages/LiveMonitoringPage";
import { SystemSettingsPage } from "./pages/SystemSettingsPage";
import { TableManagementPage } from "./pages/TableManagementPage";
import { ZoneConfigurationPage } from "./pages/ZoneConfigurationPage";
import type { NavPage } from "./types/visiondine";

export default function App() {
  const [loaded, setLoaded] = useState(false);
  const [exploringConsole, setExploringConsole] = useState(false);
  const [activePage, setActivePage] = useState<NavPage>("live");
  const { telemetry, wsConnected, backendReachable, serverOffsetMs } = useVisionDineSocket();

  const handleSceneReady = useCallback(() => {
    setLoaded(true);
  }, []);

  const renderPage = () => {
    switch (activePage) {
      case "live":
        return <LiveMonitoringPage telemetry={telemetry} serverOffsetMs={serverOffsetMs} />;
      case "tables":
        return (
          <TableManagementPage
            tables={telemetry?.tables || []}
            serverOffsetMs={serverOffsetMs}
            onNavigate={setActivePage}
          />
        );
      case "zones":
        return <ZoneConfigurationPage camera={telemetry?.camera || null} />;
      case "cameras":
        return <CameraManagementPage />;
      case "settings":
        return <SystemSettingsPage model={telemetry?.model || null} />;
    }
  };

  const isPureHero = !loaded || !exploringConsole;

  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <div
          className={`relative min-h-screen bg-[#0F110D] text-[#F0E5C8] ${
            !loaded ? "cursor-crosshair" : !exploringConsole ? "cursor-none overflow-hidden" : ""
          }`}
        >
          {/* SVG feTurbulence fine film grain overlay */}
          <div className="film-grain-overlay" aria-hidden="true" />

          {/* Exact 66,000-dot WebGL Spatial Stage + 96-dot SVG Ring Loader */}
          <SpatialDotsScene
            tables={telemetry?.tables || []}
            ready={loaded}
            spatialFocusMode={isPureHero}
            onReady={handleSceneReady}
          />

          {/* Pure Hero Overlay: displays ONLY the 66,000-dot human bust animation until user clicks Enter to explore */}
          {loaded && !exploringConsole && (
            <main
              data-phase="ready"
              className="pointer-events-none fixed inset-0 z-20 overflow-hidden select-none"
            >
              <a
                href="./"
                onClick={(e) => {
                  e.preventDefault();
                  setExploringConsole(true);
                }}
                className="pointer-events-auto absolute left-[clamp(20px,4vw,64px)] top-[20px] font-editorial text-[26px] leading-none text-[#F0E5C8]/90 transition-[opacity,transform] duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-[#F0E5C8] hover:underline hover:underline-offset-4"
              >
                VisionDine.
              </a>

              <h1 className="absolute left-[clamp(20px,4vw,64px)] top-[72px] m-0 text-[16px] font-normal tracking-[-0.01em] text-[#F0E5C8] transition-[opacity,transform] duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] md:top-1/2 md:-translate-y-1/2 md:text-[clamp(17px,1.6vw,24px)]">
                VisionDine AI
              </h1>

              <p className="absolute right-[clamp(20px,4vw,64px)] top-[72px] m-0 text-[16px] font-normal tracking-[-0.01em] text-[#7F8A6A] transition-[opacity,transform] delay-150 duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] md:top-1/2 md:-translate-y-1/2 md:text-[clamp(17px,1.6vw,24px)]">
                Monitors dining tables with AI
              </p>

              <p className="font-mono-tech absolute bottom-[60px] left-1/2 m-0 -translate-x-1/2 whitespace-nowrap text-[11px] uppercase tracking-[0.12em] text-[#F0E5C8]/45 transition-[opacity,transform] delay-500 duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] md:bottom-[22px]">
                Move the light
              </p>

              <button
                type="button"
                onClick={() => setExploringConsole(true)}
                className="vd-hero-pill pointer-events-auto fixed bottom-[12px] right-[12px] left-auto z-30 cursor-pointer rounded-[6px] bg-[#FFFFFF] px-[9px] py-[6px] font-mono-tech text-[11px] tracking-[0.04em] text-[#111111] shadow-[0_0_0_1px_rgba(17,17,17,0.1),0_10px_24px_-12px_rgba(0,0,0,0.4)] transition hover:bg-[#F0E5C8] sm:bottom-[20px] sm:left-[20px] sm:right-auto sm:px-[12px] sm:py-[8px] sm:text-[12px]"
              >
                Enter to explore →
              </button>
            </main>
          )}

          {/* 5-Option Floating Console (shown ONLY after user enters to explore) */}
          {loaded && exploringConsole && (
            <DashboardLayout
              activePage={activePage}
              onNavigate={setActivePage}
              telemetry={telemetry}
              wsConnected={wsConnected}
              backendReachable={backendReachable}
              onBackToHero={() => setExploringConsole(false)}
            >
              {renderPage()}
            </DashboardLayout>
          )}
        </div>
      </MotionConfig>
    </ErrorBoundary>
  );
}
