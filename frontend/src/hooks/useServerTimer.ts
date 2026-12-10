import { useEffect, useState } from "react";

export function formatDurationMMSS(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Computes elapsed seconds from server-authoritative occupancy_start_time
 * plus synchronized server clock offset. Never relies on browser intervals as truth.
 */
export function useSyncedDuration(
  occupancyStartIso: string | null,
  serverOffsetMs: number,
  active: boolean,
  paused = false,
  fallbackSeconds = 0
): number {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!active || paused || !occupancyStartIso) return;
    const id = window.setInterval(() => {
      setTick((t) => (t + 1) % 1000000);
    }, 1000);
    return () => window.clearInterval(id);
  }, [active, paused, occupancyStartIso]);

  void tick;
  if (!active || !occupancyStartIso) return 0;
  if (paused) return fallbackSeconds;
  const startMs = Date.parse(occupancyStartIso);
  if (Number.isNaN(startMs)) return 0;
  const serverNowMs = Date.now() + serverOffsetMs;
  return Math.max(0, (serverNowMs - startMs) / 1000);
}
