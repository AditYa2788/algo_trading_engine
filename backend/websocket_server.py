import os
import asyncio
import json
import logging
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Response
import redis.asyncio as redis

from prometheus_client import Counter, Gauge, CollectorRegistry, generate_latest, CONTENT_TYPE_LATEST
from env_loader import load_backend_env

load_backend_env()

REDIS_HOST          = os.getenv('REDIS_HOST', 'localhost')
REDIS_PORT          = int(os.getenv('REDIS_PORT', '6379'))
REDIS_DB            = int(os.getenv('REDIS_DB', '0'))
BROADCASTER_PORT    = int(os.getenv('BROADCASTER_PORT', '8000'))
REDIS_PUBSUB_CHANNEL = os.getenv('REDIS_PUBSUB_CHANNEL', 'market_updates')
WS_HISTORY_LIMIT    = int(os.getenv('WS_HISTORY_LIMIT', '1000'))

logging.basicConfig(level=logging.INFO, format="%(asctime)s | BROADCASTER | %(message)s")

app = FastAPI()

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


@app.on_event("startup")
async def startup_event():
    asyncio.create_task(redis_listener())


@app.websocket("/ws/market")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()

    # ── Step 1: send history BEFORE joining the broadcast pool ──────────────
    # This guarantees no live message can arrive while we're sending history,
    # eliminating the race condition entirely.
    try:
        raw = await redis_client.lrange('trade_history', 0, WS_HISTORY_LIMIT - 1)
        if raw:
            # lpush stores newest-first; reverse so the client gets oldest-first
            trades = [json.loads(t) for t in reversed(raw)]
            await websocket.send_text(json.dumps({"event": "HISTORY", "trades": trades}))
            logging.info(f"Sent {len(trades)} historical trades to new client.")
            BROADCASTER_HISTORY_FRAMES_SENT_TOTAL.inc()
        else:
            logging.info("No trade history yet — skipping HISTORY frame.")
    except Exception as e:
        logging.error(f"Failed to send history to new client: {e}")

    # ── Step 2: now subscribe to live broadcast ──────────────────────────────
    manager.add(websocket)

    try:
        while True:
            # Keep the connection alive; we don't expect client → server messages.
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.remove(websocket)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=BROADCASTER_PORT)
