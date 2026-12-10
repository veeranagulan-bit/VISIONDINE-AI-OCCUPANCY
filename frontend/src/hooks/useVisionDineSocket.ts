import { useCallback, useEffect, useRef, useState } from "react";
import { api, getWsUrl } from "../services/api";
import type { TelemetryPayload } from "../types/visiondine";

export interface SocketState {
  telemetry: TelemetryPayload | null;
  wsConnected: boolean;
  backendReachable: boolean;
  serverOffsetMs: number;
  lastError: string | null;
  reconnectNow: () => void;
}

export function useVisionDineSocket(): SocketState {
  const [telemetry, setTelemetry] = useState<TelemetryPayload | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [backendReachable, setBackendReachable] = useState(false);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef(0);
  const unmountedRef = useRef(false);

  const cleanupSocket = useCallback(() => {
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    const ws = wsRef.current;
    if (ws) {
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.CONNECTING) {
        // Avoid aborting handshake mid-flight in StrictMode
        ws.onopen = () => ws.close();
      } else {
        ws.onopen = null;
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      }
      wsRef.current = null;
    }
  }, []);

  const connect = useCallback(() => {
    if (unmountedRef.current) return;
    cleanupSocket();

    try {
      const ws = new WebSocket(getWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current) return;
        retryAttemptRef.current = 0;
        setWsConnected(true);
        setBackendReachable(true);
        setLastError(null);

        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send("ping");
          }
        }, 15000);
      };

      ws.onmessage = (evt) => {
        if (unmountedRef.current) return;
        try {
          const data = JSON.parse(evt.data);
          if (data?.type === "telemetry") {
            const payload = data as TelemetryPayload;
            const serverMs = Date.parse(payload.server_time);
            if (!Number.isNaN(serverMs)) {
              setServerOffsetMs(serverMs - Date.now());
            }
            setTelemetry(payload);
            setBackendReachable(true);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        if (unmountedRef.current) return;
        setLastError("WebSocket connection interrupted.");
      };

      ws.onclose = () => {
        if (unmountedRef.current) return;
        setWsConnected(false);
        cleanupSocket();
        const delay = Math.min(8000, 1000 * Math.pow(1.5, retryAttemptRef.current));
        retryAttemptRef.current += 1;
        retryTimerRef.current = window.setTimeout(() => {
          connect();
        }, delay);
      };
    } catch (err) {
      setWsConnected(false);
      setLastError(err instanceof Error ? err.message : "Failed to initialize WebSocket.");
    }
  }, [cleanupSocket]);

  useEffect(() => {
    unmountedRef.current = false;
    const initTimer = window.setTimeout(() => {
      if (!unmountedRef.current) connect();
    }, 60);

    // Verify REST reachability independently when WS is down
    const healthPoll = window.setInterval(async () => {
      if (wsRef.current?.readyState === WebSocket.OPEN) return;
      try {
        await api.getHealth();
        if (!unmountedRef.current) setBackendReachable(true);
      } catch {
        if (!unmountedRef.current) setBackendReachable(false);
      }
    }, 5000);

    return () => {
      unmountedRef.current = true;
      window.clearTimeout(initTimer);
      window.clearInterval(healthPoll);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      cleanupSocket();
    };
  }, [connect, cleanupSocket]);

  return {
    telemetry,
    wsConnected,
    backendReachable,
    serverOffsetMs,
    lastError,
    reconnectNow: connect,
  };
}
