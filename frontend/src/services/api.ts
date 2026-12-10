import type {
  AnalyticsResponse,
  CameraRecord,
  HealthResponse,
  ModelStatus,
  OccupancySessionRecord,
  RuntimeSettings,
  TableLiveState,
  ZoneConfig,
} from "../types/visiondine";

const API_BASE_STORAGE_KEY = "visiondine_api_base";
const ENV_API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

export function getApiBase(): string {
  try {
    const saved = window.localStorage.getItem(API_BASE_STORAGE_KEY);
    if (saved && saved.trim()) {
      return saved.trim().replace(/\/+$/, "");
    }
  } catch {
    // ignore storage access issues
  }
  return ENV_API_BASE;
}

export function setApiBase(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, "");
  try {
    if (cleaned) {
      window.localStorage.setItem(API_BASE_STORAGE_KEY, cleaned);
    } else {
      window.localStorage.removeItem(API_BASE_STORAGE_KEY);
    }
  } catch {
    // ignore storage access issues
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getApiBase();
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      detail = body.detail || body.message || detail;
    } catch {
      if (res.status === 405 && !base) {
        detail = "Backend API URL is not configured for this deployed site (got 405 from static host). Set Backend URL to your FastAPI server (e.g. http://localhost:8000) in System Settings.";
      }
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export function getWsUrl(): string {
  try {
    const saved = window.localStorage.getItem(API_BASE_STORAGE_KEY);
    if (saved && saved.trim()) {
      const url = new URL(saved.trim());
      const wsProto = url.protocol === "https:" ? "wss:" : "ws:";
      return `${wsProto}//${url.host}/ws/live`;
    }
  } catch {
    // fallback to env or host
  }
  if (import.meta.env.VITE_WS_URL) {
    return import.meta.env.VITE_WS_URL;
  }
  if (ENV_API_BASE) {
    try {
      const url = new URL(ENV_API_BASE);
      const wsProto = url.protocol === "https:" ? "wss:" : "ws:";
      return `${wsProto}//${url.host}/ws/live`;
    } catch {
      // ignore invalid URL
    }
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws/live`;
}

export function getVideoStreamUrl(annotated = true): string {
  return `${getApiBase()}/api/video/stream?annotated=${annotated ? "true" : "false"}`;
}

export function getVideoSnapshotUrl(annotated = false, cacheBust?: number): string {
  return `${getApiBase()}/api/video/snapshot?annotated=${annotated ? "true" : "false"}&t=${cacheBust || Date.now()}`;
}

export const api = {
  getHealth: () => request<HealthResponse>("/api/health"),

  // Tables
  getTables: () => request<{ server_time: string; tables: TableLiveState[] }>("/api/tables"),
  createTable: (payload: {
    table_id: string;
    name: string;
    camera_id: string;
    capacity: number;
    points?: number[][];
  }) => request("/api/tables", { method: "POST", body: JSON.stringify(payload) }),
  updateTable: (
    tableId: string,
    payload: { name?: string; camera_id?: string; capacity?: number; enabled?: boolean }
  ) => request(`/api/tables/${encodeURIComponent(tableId)}`, { method: "PUT", body: JSON.stringify(payload) }),
  deleteTable: (tableId: string) =>
    request(`/api/tables/${encodeURIComponent(tableId)}`, { method: "DELETE" }),

  // Zones
  getZones: (cameraId?: string) =>
    request<{ zones: ZoneConfig[]; note: string }>(
      `/api/zones${cameraId ? `?camera_id=${encodeURIComponent(cameraId)}` : ""}`
    ),
  saveZone: (zone: ZoneConfig) => request<{ zone: ZoneConfig; zones: ZoneConfig[] }>("/api/zones", { method: "POST", body: JSON.stringify(zone) }),
  updateZone: (tableId: string, zone: Partial<ZoneConfig>) =>
    request<{ zone: ZoneConfig; zones: ZoneConfig[] }>(`/api/zones/${encodeURIComponent(tableId)}`, {
      method: "PUT",
      body: JSON.stringify(zone),
    }),
  deleteZone: (tableId: string) =>
    request<{ deleted: string; zones: ZoneConfig[] }>(`/api/zones/${encodeURIComponent(tableId)}`, {
      method: "DELETE",
    }),
  reloadZones: () => request<{ zones: ZoneConfig[] }>("/api/zones/reload", { method: "POST" }),
  resetDefaultZones: () => request<{ zones: ZoneConfig[] }>("/api/zones/reset-defaults", { method: "POST" }),

  // Camera & Video Controls
  startCamera: (payload: {
    camera_id: string;
    source_type: "rtsp" | "webcam" | "video";
    source?: string;
    webcam_index?: number;
    loop_video?: boolean;
  }) => request("/api/camera/start", { method: "POST", body: JSON.stringify(payload) }),
  stopCamera: () => request("/api/camera/stop", { method: "POST" }),
  pauseCamera: () => request("/api/camera/pause", { method: "POST" }),
  resumeCamera: () => request("/api/camera/resume", { method: "POST" }),
  restartCamera: () => request("/api/camera/restart", { method: "POST" }),
  listVideos: () =>
    request<{ videos: Array<{ filename: string; path: string; size_mb: number }> }>("/api/videos"),
  uploadVideo: (file: File, autoStart = true, cameraId = "CAM-01") => {
    const fd = new FormData();
    fd.append("file", file);
    return request<{ filename: string; path: string; resolution: string; auto_started: boolean }>(
      `/api/video/upload?auto_start=${autoStart}&camera_id=${encodeURIComponent(cameraId)}`,
      { method: "POST", body: fd }
    );
  },

  // Cameras CRUD
  getCameras: () => request<{ cameras: CameraRecord[] }>("/api/cameras"),
  saveCamera: (payload: {
    camera_id: string;
    name: string;
    source_type: "rtsp" | "webcam" | "video";
    rtsp_url?: string;
    webcam_index?: number;
    resolution?: string;
    assigned_tables?: string[];
  }) => request<{ camera: CameraRecord }>("/api/cameras", { method: "POST", body: JSON.stringify(payload) }),
  deleteCamera: (cameraId: string) =>
    request(`/api/cameras/${encodeURIComponent(cameraId)}`, { method: "DELETE" }),
  testCamera: (cameraId: string) =>
    request<{ ok: boolean; camera_id: string; resolution?: string; error?: string }>(
      `/api/cameras/${encodeURIComponent(cameraId)}/test`,
      { method: "POST" }
    ),

  // Analytics & History
  getAnalytics: (range: string, startDate?: string, endDate?: string) => {
    const params = new URLSearchParams({ range });
    if (startDate) params.set("start_date", startDate);
    if (endDate) params.set("end_date", endDate);
    return request<AnalyticsResponse>(`/api/analytics?${params.toString()}`);
  },
  getAnalyticsCsvUrl: (range: string, startDate?: string, endDate?: string) => {
    const params = new URLSearchParams({ range });
    if (startDate) params.set("start_date", startDate);
    if (endDate) params.set("end_date", endDate);
    return `${getApiBase()}/api/analytics/export?${params.toString()}`;
  },
  getHistory: (params: {
    table_id?: string;
    search?: string;
    start_date?: string;
    end_date?: string;
    page?: number;
    page_size?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.table_id) qs.set("table_id", params.table_id);
    if (params.search) qs.set("search", params.search);
    if (params.start_date) qs.set("start_date", params.start_date);
    if (params.end_date) qs.set("end_date", params.end_date);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    return request<{
      database_connected: boolean;
      items: OccupancySessionRecord[];
      total: number;
      page: number;
      page_size: number;
      total_pages: number;
    }>(`/api/occupancy/history?${qs.toString()}`);
  },
  getHistoryCsvUrl: (tableId?: string, startDate?: string, endDate?: string) => {
    const qs = new URLSearchParams();
    if (tableId) qs.set("table_id", tableId);
    if (startDate) qs.set("start_date", startDate);
    if (endDate) qs.set("end_date", endDate);
    return `${getApiBase()}/api/occupancy/history/export?${qs.toString()}`;
  },

  // AI Model & Settings
  getModelStatus: () => request<ModelStatus>("/api/model/status"),
  reloadModel: (payload: {
    model_path?: string;
    confidence_threshold?: number;
    iou_threshold?: number;
    tracker?: "botsort.yaml" | "bytetrack.yaml";
    inference_fps?: number;
    allow_fallback?: boolean;
    device?: string;
  }) => request<ModelStatus>("/api/model/load", { method: "POST", body: JSON.stringify(payload) }),
  getSettings: () => request<RuntimeSettings>("/api/settings"),
  updateSettings: (payload: Partial<RuntimeSettings>) =>
    request<RuntimeSettings>("/api/settings", { method: "PUT", body: JSON.stringify(payload) }),
};
