import os
import asyncio
import contextlib
import json
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Response
import redis.asyncio as redis

from prometheus_client import Counter, Gauge, CollectorRegistry, generate_latest, CONTENT_TYPE_LATEST
from env_loader import load_backend_env
from log_config import setup_logging

load_backend_env()
setup_logging("broadcaster")

REDIS_HOST          = os.getenv('REDIS_HOST', 'localhost')
REDIS_PORT          = int(os.getenv('REDIS_PORT', '6379'))
REDIS_DB            = int(os.getenv('REDIS_DB', '0'))
BROADCASTER_PORT    = int(os.getenv('BROADCASTER_PORT', '8000'))
REDIS_PUBSUB_CHANNEL = os.getenv('REDIS_PUBSUB_CHANNEL', 'market_updates')
WS_HISTORY_LIMIT    = int(os.getenv('WS_HISTORY_LIMIT', '1000'))



@asynccontextmanager
async def lifespan(app: FastAPI):
    """Background Redis listener; replaces deprecated @app.on_event('startup')."""
    task = asyncio.create_task(redis_listener())
    yield
    task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await task


app = FastAPI(lifespan=lifespan)

# Broadcaster metrics are exposed via /metrics (Prometheus scrapes this container).
_REGISTRY = CollectorRegistry()
BROADCASTER_ACTIVE_CONNECTIONS = Gauge(
    "broadcaster_active_connections",
    "Number of active WebSocket clients connected to the broadcaster",
    registry=_REGISTRY,
)
BROADCASTER_REDIS_MESSAGES_TOTAL = Counter(
    "broadcaster_redis_messages_total",
    "Redis pub/sub messages received by the broadcaster",
    registry=_REGISTRY,
)
BROADCASTER_BROADCAST_TOTAL = Counter(
    "broadcaster_broadcast_total",
    "Number of messages broadcast to all connected clients",
    registry=_REGISTRY,
)
BROADCASTER_BROADCAST_ERRORS_TOTAL = Counter(
    "broadcaster_broadcast_errors_total",
    "Number of per-client broadcast failures",
    registry=_REGISTRY,
)
BROADCASTER_HISTORY_FRAMES_SENT_TOTAL = Counter(
    "broadcaster_history_frames_sent_total",
    "Number of HISTORY frames successfully sent to WebSocket clients",
    registry=_REGISTRY,
)

# Expose metrics for Prometheus scraping.
@app.get("/metrics")
async def metrics():
    return Response(generate_latest(_REGISTRY), media_type=CONTENT_TYPE_LATEST)

# Shared async Redis client used by both the listener and the endpoint handler
socket_path = "/var/run/redis/redis.sock"
if os.path.exists(socket_path):
    redis_client = redis.Redis(unix_socket_path=socket_path, db=REDIS_DB, decode_responses=True)
    logging.info("Broadcaster connected to Redis via Unix Domain Socket.")
else:
    redis_client = redis.Redis(host=REDIS_HOST, port=REDIS_PORT, db=REDIS_DB, decode_responses=True)


class ConnectionManager:
    def __init__(self):
        self.active_connections: list[WebSocket] = []

    def add(self, websocket: WebSocket):
        self.active_connections.append(websocket)
        BROADCASTER_ACTIVE_CONNECTIONS.set(len(self.active_connections))
        logging.info(f"Client joined broadcast pool. Total: {len(self.active_connections)}")

    def remove(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)
            BROADCASTER_ACTIVE_CONNECTIONS.set(len(self.active_connections))
            logging.info(f"Client left broadcast pool. Total: {len(self.active_connections)}")

    async def broadcast(self, message: str):
        if not self.active_connections:
            return

        async def send_to(ws: WebSocket):
            try:
                await ws.send_text(message)
            except Exception as e:
                logging.error(f"Broadcast failed for a client: {e}")
                BROADCASTER_BROADCAST_ERRORS_TOTAL.inc()
                self.remove(ws)

        BROADCASTER_BROADCAST_TOTAL.inc()
        await asyncio.gather(*(send_to(ws) for ws in list(self.active_connections)))


manager = ConnectionManager()


async def redis_listener():
    """Polls Redis Pub/Sub and broadcasts each message to all live clients."""
    try:
        pubsub = redis_client.pubsub()
        await pubsub.subscribe(REDIS_PUBSUB_CHANNEL)
        logging.info(f"Subscribed to Redis '{REDIS_PUBSUB_CHANNEL}' channel.")

        while True:
            message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
            if message and message['type'] == 'message':
                BROADCASTER_REDIS_MESSAGES_TOTAL.inc()
                await manager.broadcast(message['data'])
            else:
                await asyncio.sleep(0.005)

    except Exception as e:
        logging.error(f"Redis Listener Error: {e}")


@app.websocket("/ws/market")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    joined = False

    # ── Step 1: send history BEFORE joining the broadcast pool ──────────────
    # If the client disconnects mid-send (e.g. React Strict Mode remount), do not
    # add the socket to the pool or call receive_text() — that raises RuntimeError.
    try:
        raw = await redis_client.lrange("trade_history", 0, WS_HISTORY_LIMIT - 1)
        if raw:
            trades = [json.loads(t) for t in reversed(raw)]
            payload = json.dumps({"event": "HISTORY", "trades": trades})
            await websocket.send_text(payload)
            logging.info(f"Sent {len(trades)} historical trades to new client.")
            BROADCASTER_HISTORY_FRAMES_SENT_TOTAL.inc()
        else:
            logging.info("No trade history yet — skipping HISTORY frame.")
    except WebSocketDisconnect:
        logging.info("Client disconnected before HISTORY completed — closing handler.")
        return
    except Exception as e:
        logging.error(f"Failed to send history to new client: {e}")
        with contextlib.suppress(Exception):
            await websocket.close(code=1011)
        return

    # ── Step 2: now subscribe to live broadcast ──────────────────────────────
    manager.add(websocket)
    joined = True

    try:
        while True:
            # Keep the connection alive; we don't expect client → server messages.
            # 30-second timeout so abrupt disconnects are detected quickly instead
            # of waiting for the OS TCP keepalive (default ~2 hrs on Linux).
            try:
                await asyncio.wait_for(websocket.receive_text(), timeout=30.0)
            except asyncio.TimeoutError:
                pass  # client still alive, just not sending — loop again
    except WebSocketDisconnect:
        pass
    finally:
        if joined:
            manager.remove(websocket)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=BROADCASTER_PORT)
