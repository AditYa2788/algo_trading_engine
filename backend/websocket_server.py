import asyncio
import json
import logging
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
import redis.asyncio as redis

logging.basicConfig(level=logging.INFO, format="%(asctime)s | BROADCASTER | %(message)s")

app = FastAPI()

class ConnectionManager:
    def __init__(self):
        # Store all active WebSocket connections
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)
        logging.info(f"New client connected. Total clients: {len(self.active_connections)}")

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)
            logging.info(f"Client disconnected. Total clients: {len(self.active_connections)}")

    async def broadcast(self, message: str):
        """Send the Redis message to all connected React clients."""
        for connection in self.active_connections:
            try:
                await connection.send_text(message)
            except Exception as e:
                logging.error(f"Failed to send to a client: {e}")
                self.disconnect(connection)

manager = ConnectionManager()

async def redis_listener():
    """Background task that constantly listens to the Redis Pub/Sub channel."""
    try:
        redis_client = redis.Redis(host='localhost', port=6379, db=0, decode_responses=True)
        pubsub = redis_client.pubsub()
        await pubsub.subscribe('market_updates')
        logging.info("Subscribed to Redis 'market_updates' channel.")

        # Use get_message() polling instead of `async for pubsub.listen()` which
        # has a known race condition causing RuntimeError in redis.asyncio.
        while True:
            message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
            if message and message['type'] == 'message':
                await manager.broadcast(message['data'])
            else:
                await asyncio.sleep(0.005)

    except Exception as e:
        logging.error(f"Redis Listener Error: {e}")

@app.on_event("startup")
async def startup_event():
    """Start the Redis listener in the background when the FastAPI server starts."""
    asyncio.create_task(redis_listener())

@app.websocket("/ws/market")
async def websocket_endpoint(websocket: WebSocket):
    """The endpoint the NextBull React frontend will connect to."""
    await manager.connect(websocket)
    try:
        while True:
            # We don't expect the client to send data over this socket (it's read-only for them),
            # but we need to keep the connection open and listen for disconnects.
            data = await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket)

if __name__ == "__main__":
    import uvicorn
    # Run the server on port 8000
    uvicorn.run(app, host="0.0.0.0", port=8000)