
***

# Project Synthetic-Bull: Core Backend Infrastructure

## Overview
[cite_start]This repository contains the backend infrastructure for Project Synthetic-Bull, a completely self-contained, real-time simulated exchange[cite: 3, 6]. [cite_start] this system features a high-throughput matching engine, a synthetic market generator driven by quantitative models, and an event-driven microservice architecture designed to handle high-frequency trading data with zero external data dependencies[cite: 8, 30].

---

## System Architecture

The backend operates on a **Redis-backed Event-Driven Microservice Architecture**. [cite_start]This design decouples order ingestion from trade execution, ensuring the core matching engine never blocks or crashes under heavy load spikes[cite: 41].

### Data Flow
1. **Ingestion**: The API Gateway and the Synthetic Market Generator push normalized JSON order payloads into a Redis Queue (`incoming_orders`).
2. **Execution**: The Core Matching Engine continuously pops orders from the queue and processes them against its strict In-Memory Limit Order Book (LOB).
3. **Broadcast**: Upon trade execution or order book depth changes, the Engine publishes payloads to a Redis Pub/Sub channel (`market_updates`).
4. **Streaming**: The WebSocket Broadcaster listens to the Pub/Sub channel and fans out the live data to all connected React clients.

---

## Core Components & Microservices

### 1. The Core Matching Engine (`matching_engine.py`)
The heart of the exchange. [cite_start]It operates as an isolated, single-threaded Python worker that strictly processes orders using **Price-Time Priority**[cite: 12].
* [cite_start]**In-Memory Limit Order Book**: Utilizes Python dictionaries for $O(1)$ price level lookups and `collections.deque` for First-In-First-Out (FIFO) time priority at each price level[cite: 11].
* [cite_start]**Supported Order Types**: Strictly handles `LIMIT`, `MARKET`, and `CANCEL` message types[cite: 11].
* **Execution Logic**: Enforces Maker/Taker logic, ensuring trades always execute at the resting Maker's price to guarantee market fairness.

### 2. Synthetic Market Generator (`market_generator.py`)
[cite_start]Acts as the automated liquidity provider and market baseline[cite: 13, 27].
* [cite_start]**Mathematical Model**: Calculates the baseline asset price using Geometric Brownian Motion (GBM)[cite: 14]:
  $S_{t}=S_{o}exp((\mu-\sigma^{2}/2)t+\sigma W_{t})$
* [cite_start]**Order Injection**: Continuously submits a randomized flurry of Limit Bids and Asks around the moving baseline to populate the order book and simulate real market liquidity[cite: 15].

### 3. API Gateway (`api_gateway.py`)
[cite_start]The ingestion point for all human user orders[cite: 22].
* **Framework**: Built with FastAPI for high-performance async I/O.
* **Validation**: Utilizes strict Pydantic `V2` models to mathematically guarantee that no malformed payloads, negative prices, or illogical order types reach the core engine.

### 4. WebSocket Broadcaster (`websocket_server.py`)
[cite_start]The real-time streaming layer[cite: 17].
* **Framework**: Built with FastAPI's native asynchronous WebSocket support.
* **Function**: Maintains persistent connections with the frontend UI, broadcasting live trade executions (for candlestick charting) and order book depth updates instantaneously.

---

## Algorithmic Optimizations

[cite_start]To handle the required throughput of 50-100 order messages per second without severe latency, the system utilizes the following algorithmic patterns[cite: 32]:

* **O(1) Lazy Deletion for Cancellations**: Instead of performing an $O(N)$ search through queues to cancel an order, the engine maintains a master Hash Map (`order_map`). Cancel requests instantly flag the order's status as `CANCELED` in memory. The engine then simply discards the dead order when it eventually reaches the front of the matching queue.
* **Blocking List Pops (`BLPOP`)**: The matching engine does not waste CPU cycles via active polling. It uses Redis `BLPOP` to remain entirely dormant until an order physically enters the queue, resulting in maximum CPU efficiency.

---

## Roadmap: What We Must Build Next

[cite_start]While the core math and routing are fully functional, several critical systems remain unbuilt to satisfy the competition constraints[cite: 29].

### Phase 1: Infrastructure & Deployment
* **Dockerization**: The entire system must be containerized. [cite_start]We need to write a `docker-compose.yml` file that orchestrates the Redis image and all four Python services so they launch simultaneously with a single command[cite: 35].
* **Environment Variables**: Abstract hardcoded ports and Redis hostnames into `.env` configurations.

### Phase 2: The NextBull Web Terminal (Frontend)
* **React/Next.js Architecture**: Setup the frontend framework.
* [cite_start]**Data Visualization**: Integrate a charting library (e.g., Lightweight Charts by TradingView) to render the live, auto-updating Candlestick chart (1-second intervals) using the WebSocket trade stream[cite: 19].
* [cite_start]**Order Book UI**: Build the visual representation of the Bid/Ask depth[cite: 20].
* [cite_start]**Portfolio Logic**: Build the client-side state management (Redux or Context API) to track the simulated \$100,000 starting capital and calculate live Profit & Loss (P&L)[cite: 23, 33].

### Phase 3: The Quantitative Bots (Optional but Recommended)
* [cite_start]**Market Maker Bot**: Write a script that monitors the WebSocket depth and dynamically places Limit Bids slightly below the mid-price and Limit Asks slightly above, attempting to profit from the spread[cite: 27].
* [cite_start]**Alpha Bot**: Write a directional trading script that ingests the live data stream, calculates Moving Average Crossovers, and fires Market Orders when trends are detected[cite: 28].

### Phase 4: Engine Refinements (Edge Cases)
* **Garbage Collection**: Implement a background routine in the matching engine to periodically purge Lazy-Deleted orders that get left behind deep in the order book.
* **Self-Trade Prevention**: Add logic to prevent Wash Trading (e.g., preventing the "Alpha Bot" from matching against a resting order placed by the "Market Maker Bot" if they share an internal system identifier).

***