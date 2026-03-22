#!/usr/bin/env bash
# start.sh — opens one gnome-terminal with 7 tabs for every Synthetic-Bull service

PROJECT="$(cd "$(dirname "$0")" && pwd)"
BACKEND="$PROJECT/backend"
FRONTEND="$PROJECT/frontend"

# Helper: build the bash command that each tab will execute.
# It prints a coloured header, runs the command, and keeps the tab open on exit.
tab_cmd() {
    local title="$1"
    local cmd="$2"
    printf 'echo -e "\\e[1;36m=== %s ===\\e[0m"; cd %s; %s; echo -e "\\e[1;31m[exited — press Enter to close]\\e[0m"; read' \
        "$title" "$PROJECT" "$cmd"
}

gnome-terminal \
    --tab --title="Redis"             -- bash -c "$(tab_cmd 'Redis Server'      'redis-server')" \
    --tab --title="Engine"            -- bash -c "$(tab_cmd 'Matching Engine'   "cd '$BACKEND' && python matching_engine.py")" \
    --tab --title="Generator"         -- bash -c "$(tab_cmd 'Market Generator'  "cd '$BACKEND' && python market_generator.py")" \
    --tab --title="Gateway"           -- bash -c "$(tab_cmd 'API Gateway'       "cd '$BACKEND' && python api_gateway.py")" \
    --tab --title="Portfolio"         -- bash -c "$(tab_cmd 'Portfolio Service' "cd '$BACKEND' && python portfolio_service.py")" \
    --tab --title="Broadcaster"       -- bash -c "$(tab_cmd 'WS Broadcaster'    "cd '$BACKEND' && python websocket_server.py")" \
    --tab --title="Frontend"          -- bash -c "$(tab_cmd 'Frontend (Vite)'   "cd '$FRONTEND' && npm run dev")" \
    &
