# VisionDine AI

**Real-Time Restaurant Table Occupancy Detection and Intelligent Monitoring System Using Computer Vision**

VisionDine AI transforms live RTSP CCTV feeds, local webcams, and uploaded MP4 footage into real-time table occupancy telemetry using **YOLO26x** person detection, **BoT-SORT / ByteTrack** multi-object tracking, polygon zone association, a server-authoritative occupancy state machine, **MongoDB** session persistence, and a **React + TypeScript + Three.js WebGL** spatial monitoring interface.

---

## Architecture & Key Features

- **Real Computer Vision (`backend/app/detection`, `tracking`, `zones`)**
  - Loads **YOLO26x** (`models/yolo26x.pt`) via Ultralytics for **person-class only** detection (COCO class `0`). No facial recognition or customer PII is used.
  - Explicit compatibility reporting with optional documented fallback (`YOLO_ALLOW_FALLBACK=true`); never reports YOLO26x as active if a fallback is loaded.
  - Persistent multi-object tracking via **BoT-SORT** (`botsort.yaml`) or **ByteTrack** (`bytetrack.yaml`) with frame persistence filtering.
  - Foot-point spatial geometry maps tracked people to six primary table zones (`T01`–`T06`) calibrated in reference coordinates (`1280x720`) with automatic resolution scaling and nearest-centroid tie-breaking.
  - *Note:* Initial zones in `config/default_zones.json` are calibrated for one fixed camera angle; additional cameras and custom polygons can be configured via the Zone Configuration UI.
- **Occupancy State Machine & Server Timers (`backend/app/computer_vision`)**
  - Configurable confirmation threshold, release delay, and minimum tracking persistence prevent false flickering.
  - Independent server-side UTC timestamps synchronize live timers across WebSocket reconnects.
  - Completed sessions are saved once to MongoDB `occupancy_sessions` (no duplicate sessions).
- **WebGL & Motion Design (`frontend/src/animations`)**
  - Custom 96-particle clockwise cinematic loader driven by real `/api/health` readiness probes (Frontend, Backend, MongoDB, AI Model, Camera).
  - Three.js WebGL ambient particle field and cursor-responsive lighting in the moss-black (`#0F110D`), cream (`#F0E5C8`), and restrained sage/red/green palette.
  - Respects `prefers-reduced-motion`.

---

## Sample Output

- **Recorded Output Demo (`sample_data/sample_output.mp4`, 848×478 · 30 FPS · 25 s · 4.85 MB):**
  - Repository file: [sample_data/sample_output.mp4](sample_data/sample_output.mp4)
  - Direct GitHub view: https://github.com/veeranagulan-bit/VISIONDINE-AI-OCCUPANCY/blob/main/sample_data/sample_output.mp4
  - Raw stream / download: https://raw.githubusercontent.com/veeranagulan-bit/VISIONDINE-AI-OCCUPANCY/main/sample_data/sample_output.mp4

> Click **[sample_data/sample_output.mp4](sample_data/sample_output.mp4)** in the repository to view or download the sample VisionDine AI output recording.

---

## 1. Installation

### Prerequisites
- Python 3.12+
- Node.js 20+ and npm
- MongoDB 7+ / 8+ / 9+ (local `mongod` or MongoDB Atlas)

### Backend Setup
```bash
cd backend
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# Linux/macOS:
# source .venv/bin/activate

pip install -r requirements.txt
```

### Frontend Setup
```bash
cd frontend
npm install
```

---

## 2. Environment Configuration

Copy `.env.example` to `.env` in the project root:

```bash
cp .env.example .env
```

Key variables:
- `MONGODB_URI`: `mongodb://localhost:27017` (or your `mongodb+srv://...` Atlas URI)
- `MONGODB_DB_NAME`: `visiondine_ai`
- `YOLO_MODEL_PATH`: `models/yolo26x.pt`
- `YOLO_TRACKER`: `botsort.yaml` or `bytetrack.yaml`
- `YOLO_INFERENCE_FPS`: Target inference rate (e.g. `10`)
- `OCCUPANCY_CONFIRM_SECONDS` / `OCCUPANCY_RELEASE_SECONDS`: State machine hysteresis

Never commit `.env` or RTSP camera passwords to version control.

---

## 3. Database Setup (MongoDB)

Collections and indexes are automatically initialized on backend startup:
- `tables` (`table_id` unique, `camera_id`)
- `cameras` (`camera_id` unique)
- `occupancy_sessions` (`session_id` unique, `(table_id, start_time)`, `(start_time, end_time)`)
- `detection_events` (`timestamp`, `(table_id, timestamp)`)
- `system_settings` (`key` unique)

### Starting Local MongoDB (Windows example)
```powershell
mkdir C:\data\db -Force
& "C:\Program Files\MongoDB\Server\9.0\bin\mongod.exe" --dbpath C:\data\db --bind_ip 127.0.0.1 --port 27017
```

---

## 4. AI Model Setup (YOLO26x)

Place `yolo26x.pt` inside `models/yolo26x.pt` (or let Ultralytics download it automatically on first startup).

For NVIDIA GPU acceleration (CUDA), install CUDA-enabled PyTorch inside `backend/.venv`:
```bash
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124
```

---

## 5. Backend Startup

From the project root:
```bash
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

API docs are available at `http://localhost:8000/docs`.

---

## 6. Frontend Startup

```bash
cd frontend
npm run dev
```

Open `http://localhost:5173`.

---

## 7. Testing

Run the automated backend, YOLO26x, tracking, zone mapping, state machine, REST API, and WebSocket suite:
```bash
cd backend
.\.venv\Scripts\python.exe -m pytest ..\tests\test_visiondine.py -v
```

Build and type-check the frontend:
```bash
cd frontend
npm run build
```

---

## 8. Deployment

### Production Frontend Build
```bash
cd frontend
npm run build
```

### Docker Compose
```bash
docker compose up --build -d
```

### Hosting Requirements Notice
- **Live RTSP Camera Access:** Network-accessible RTSP streams require the backend host to sit on the same LAN/VPN or have secure tunnel/port access to the NVR/camera.
- **GPU Inference:** Real-time high-FPS `yolo26x` inference requires an NVIDIA CUDA-compatible GPU host (`nvidia-container-toolkit` when using Docker). CPU-only hosts can still run `yolo26x` at reduced `YOLO_INFERENCE_FPS` or use a lighter configured model.
