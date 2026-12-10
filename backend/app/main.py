"""FastAPI entry point for VisionDine AI."""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router
from app.config import get_settings
from app.services.state_service import app_state

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    await app_state.startup()
    try:
        yield
    finally:
        await app_state.shutdown()


settings = get_settings()
app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    description="Real-Time Restaurant Table Occupancy Detection and Intelligent Monitoring System",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_origin_regex=r"https?://.*",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    allow_private_network=True,
)

app.include_router(router)


@app.websocket("/ws/live")
async def websocket_live(websocket: WebSocket) -> None:
    await app_state.register_ws(websocket)
    try:
        while True:
            # Keep connection alive and accept optional client ping messages
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        app_state.unregister_ws(websocket)
    except Exception:
        app_state.unregister_ws(websocket)
