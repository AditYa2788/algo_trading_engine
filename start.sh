#!/usr/bin/env bash
# start.sh — one terminal, tmux windows for Synthetic-Bull (dev)
#
# gnome-terminal multi-`--tab` is unreliable when
# org.gnome.Terminal.Legacy.Settings new-terminal-mode is 'window'. This script
# uses tmux for all splits, then opens a single gnome-terminal that attaches.
#
# Switch window: Ctrl-b n / Ctrl-b p, or Ctrl-b w. Mouse: click names on the
# bottom status bar.

set -euo pipefail

PROJECT="$(cd "$(dirname "$0")" && pwd)"
export PROJECT
BACKEND="$PROJECT/backend"
FRONTEND="$PROJECT/frontend"
SESSION="synthetic-bull"
VENV_ACTIVATE="$PROJECT/venv/bin/activate"
export METRICS_NET="syntheticbull_local_metrics"

if ! command -v tmux >/dev/null 2>&1; then
    echo "tmux is required. Install: sudo apt install tmux" >&2
    exit 1
fi

if tmux has-session -t "$SESSION" 2>/dev/null; then
    tmux kill-session -t "$SESSION"
fi

# Build the inner shell script: header, run command, stay open on exit.
wrap() {
    local title="$1"
    local cmd="$2"
    printf 'echo -e "\\033[1;36m=== %s ===\\033[0m"; %s; echo -e "\\033[1;31m[exited - press Enter to close]\\033[0m"; read -r' "$title" "$cmd"
}

tmux new-session -d -s "$SESSION" -n frontend -c "$FRONTEND" -- bash -c "$(wrap 'Frontend (Vite)' 'command -v bun >/dev/null 2>&1 && bun dev || npm run dev')"
tmux new-window -t "$SESSION" -n redis -c "$PROJECT" -- bash -c "$(wrap 'Redis' 'sudo systemctl start redis-server && exec redis-cli')"
tmux new-window -t "$SESSION" -n pushgateway -c "$PROJECT" -- bash -c "$(wrap 'Pushgateway' 'if command -v docker >/dev/null 2>&1; then docker network create "${METRICS_NET}" >/dev/null 2>&1 || true; docker rm -f pushgateway >/dev/null 2>&1 || true; docker run --name pushgateway --network "${METRICS_NET}" -p 9091:9091 prom/pushgateway:latest; else echo "docker not installed; skip pushgateway"; read -r; fi')"
tmux new-window -t "$SESSION" -n prometheus -c "$PROJECT" -- bash -c "$(wrap 'Prometheus' 'if command -v docker >/dev/null 2>&1; then docker network create "${METRICS_NET}" >/dev/null 2>&1 || true; docker rm -f redis_exporter >/dev/null 2>&1 || true; docker rm -f prometheus >/dev/null 2>&1 || true; docker run -d --name redis_exporter --network "${METRICS_NET}" --add-host=host.docker.internal:host-gateway -e REDIS_ADDR=redis://host.docker.internal:6379 oliver006/redis_exporter:alpine >/dev/null; docker run --name prometheus --network "${METRICS_NET}" -p 9090:9090 -v "${PROJECT}/prometheus.yml:/etc/prometheus/prometheus.yml" prom/prometheus:latest --config.file=/etc/prometheus/prometheus.yml; else echo "docker not installed; skip prometheus"; read -r; fi')"
tmux new-window -t "$SESSION" -n grafana -c "$PROJECT" -- bash -c "$(wrap 'Grafana' 'if command -v docker >/dev/null 2>&1; then docker network create "${METRICS_NET}" >/dev/null 2>&1 || true; docker rm -f grafana >/dev/null 2>&1 || true; docker run --name grafana --network "${METRICS_NET}" -p 3000:3000 -v syntheticbull_grafana_data:/var/lib/grafana grafana/grafana-oss:latest; else echo "docker not installed; skip grafana"; read -r; fi')"
if [ ! -f "$VENV_ACTIVATE" ]; then
    echo "Missing venv at: $VENV_ACTIVATE" >&2
    echo "Create it first (from repo root): python3 -m venv venv && source venv/bin/activate" >&2
    exit 1
fi

tmux new-window -t "$SESSION" -n engine -c "$BACKEND" -- bash -c "$(wrap 'Matching Engine' "source $VENV_ACTIVATE && python matching_engine.py")"
tmux new-window -t "$SESSION" -n generator -c "$BACKEND" -- bash -c "$(wrap 'Market Generator' "source $VENV_ACTIVATE && python market_generator.py")"
tmux new-window -t "$SESSION" -n gateway -c "$BACKEND" -- bash -c "$(wrap 'API Gateway' "source $VENV_ACTIVATE && python api_gateway.py")"
tmux new-window -t "$SESSION" -n portfolio -c "$BACKEND" -- bash -c "$(wrap 'Portfolio Service' "source $VENV_ACTIVATE && python portfolio_service.py")"
tmux new-window -t "$SESSION" -n broadcaster -c "$BACKEND" -- bash -c "$(wrap 'WS Broadcaster' "source $VENV_ACTIVATE && python websocket_server.py")"

tmux set-option -t "$SESSION" mouse on
tmux set-option -t "$SESSION" status-position bottom

if command -v gnome-terminal >/dev/null 2>&1; then
    exec gnome-terminal --title="Synthetic Bull" -- bash -c "tmux attach -t ${SESSION}; exec bash"
else
    exec tmux attach -t "$SESSION"
fi
