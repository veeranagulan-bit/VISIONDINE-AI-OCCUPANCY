export type NavPage =
  | "live"
  | "tables"
  | "zones"
  | "cameras"
  | "settings";

export type OccupancyStatus = "FREE" | "OCCUPIED";

export interface TableLiveState {
  table_id: string;
  name: string;
  camera_id: string;
  capacity: number;
  status: OccupancyStatus;
  person_count: number;
  occupancy_start_time: string | null;
  occupancy_end_time: string | null;
  duration_seconds: number;
  current_session_id: string | null;
  last_session_duration: number | null;
  last_session_end_time: string | null;
  zone_points: number[][];
  reference_width: number;
  reference_height: number;
  pending_state: "CONFIRMING" | "RELEASING" | null;
  pending_progress: number;
}

export interface DetectionBox {
  track_id: number;
  bbox: [number, number, number, number];
  foot_point: [number, number];
  confidence: number;
  table_id: string | null;
  persistence_frames: number;
  is_confirmed_track?: boolean;
}

export interface DashboardStats {
  total_tables: number;
  occupied_tables: number;
  available_tables: number;
  occupancy_percentage: number;
  people_at_tables: number;
}

export interface CameraLiveStatus {
  camera_id: string;
  source_type: "rtsp" | "webcam" | "video";
  source_label: string;
  status: "connected" | "disconnected" | "paused" | "error" | "connecting";
  paused: boolean;
  last_error: string | null;
  resolution: string;
  frame_width: number;
  frame_height: number;
  source_fps: number;
  processing_fps: number;
  frame_index: number;
  total_frames: number;
  reconnect_attempts: number;
  active_detections: number;
}

export interface ModelStatus {
  requested_model: string;
  active_model: string | null;
  is_loaded: boolean;
  is_loading: boolean;
  is_fallback: boolean;
  load_error: string | null;
  fallback_reason: string | null;
  device: string;
  hardware_name: string;
  cuda_available: boolean;
  vram_total_mb: number | null;
  confidence_threshold: number;
  iou_threshold: number;
  tracker: "botsort.yaml" | "bytetrack.yaml" | string;
  inference_fps: number;
  last_inference_ms: number;
  total_detections: number;
  ultralytics_version: string | null;
  privacy_notice: string;
}

export interface ActivityEvent {
  event_id: string;
  timestamp: string;
  category: "detection" | "occupancy" | "system" | "camera" | "model";
  table_id: string | null;
  camera_id: string;
  description: string;
  metadata?: Record<string, unknown>;
}

export interface TelemetryPayload {
  type: "telemetry";
  server_time: string;
  stats: DashboardStats;
  tables: TableLiveState[];
  detections: DetectionBox[];
  camera: CameraLiveStatus;
  model: ModelStatus;
  database_connected: boolean;
  recent_events: ActivityEvent[];
}

export interface HealthResponse {
  status: string;
  server_time: string;
  services: {
    backend: { ready: boolean; label: string };
    database: { ready: boolean; label: string; error?: string | null };
    ai_model: {
      ready: boolean;
      loading: boolean;
      active_model: string | null;
      requested_model: string;
      is_fallback: boolean;
      error?: string | null;
    };
    camera: {
      ready: boolean;
      status: string;
      camera_id: string;
      error?: string | null;
    };
  };
  stats: DashboardStats;
}

export interface ZoneConfig {
  table_id: string;
  name: string;
  camera_id: string;
  capacity: number;
  points: number[][];
  reference_width: number;
  reference_height: number;
  enabled: boolean;
}

export interface CameraRecord {
  camera_id: string;
  name: string;
  source_type: "rtsp" | "webcam" | "video";
  masked_url: string;
  webcam_index: number;
  status: string;
  resolution: string;
  fps: number;
  assigned_tables: string[];
  last_error: string | null;
}

export interface OccupancySessionRecord {
  session_id: string;
  table_id: string;
  camera_id: string;
  start_time: string;
  end_time: string;
  duration_seconds: number;
  person_count: number;
}

export interface AnalyticsResponse {
  range: string;
  start_time: string;
  end_time: string;
  database_connected: boolean;
  has_data: boolean;
  summary: {
    total_sessions: number;
    avg_duration_seconds: number;
    peak_occupancy: number;
    most_occupied_table: string | null;
    least_occupied_table: string | null;
    avg_table_turnover: number;
  };
  table_utilization: Array<{
    table_id: string;
    sessions: number;
    total_duration_seconds: number;
    avg_duration_seconds: number;
    utilization_pct: number;
  }>;
  occupancy_trend: Array<{
    date: string;
    sessions: number;
    occupied_minutes: number;
  }>;
  hourly_occupancy: Array<{
    hour: string;
    sessions: number;
  }>;
  free_vs_occupied: Array<{
    name: string;
    value: number;
  }>;
}

export interface RuntimeSettings {
  occupancy_confirm_seconds: number;
  occupancy_release_seconds: number;
  min_track_persistence_frames: number;
  confidence_threshold: number;
  iou_threshold: number;
  inference_fps: number;
  tracker: "botsort.yaml" | "bytetrack.yaml";
  retention_hours: number;
  show_confidence_overlay: boolean;
  show_track_ids: boolean;
  privacy_mode: boolean;
}
