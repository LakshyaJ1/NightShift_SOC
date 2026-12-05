#!/usr/bin/env bash
# One command to bring the whole Nightshift demo up. Needs Docker Desktop running first.
#   PowerShell / cmd:  .\scripts\nightshift\start_all.cmd
#   Git Bash:          bash scripts/nightshift/start_all.sh
# Safe to re-run: it only starts what is down.
export MSYS_NO_PATHCONV=1
ROOT=/d/Projects/GraftCode_hackathon/sentinelmesh
WROOT=/mnt/d/Projects/GraftCode_hackathon/sentinelmesh
WINROOT='D:\Projects\GraftCode_hackathon\sentinelmesh'
LOGS=/d/Projects/GraftCode_hackathon/logs
mkdir -p "$LOGS"
up() { curl -s -m 4 -o /dev/null -w '%{http_code}' "$1" 2>/dev/null; }

echo "1/5 Docker: Postgres + Redis"
if ! timeout 20 docker info >/dev/null 2>&1; then
  echo "   Docker engine is not running: start Docker Desktop, wait for 'Engine running', then re-run."; exit 1
fi
POSTGRES_PASSWORD=ns_owner_pw POSTGRES_APP_PASSWORD=ns_app_pw POSTGRES_AGENT_PASSWORD=ns_agent_pw REDIS_PASSWORD=ns_redis_pw \
  timeout 180 docker compose -f "D:/Projects/GraftCode_hackathon/sentinelmesh/infra/docker/docker-compose.yml" up -d postgres redis > "$LOGS/compose.log" 2>&1
timeout 20 docker ps --format '   {{.Names}} {{.Status}}' | grep deeptempo

echo "2/5 Nightshift core API (WSL :6987)"
if [ "$(up http://127.0.0.1:6987/api/health)" = 200 ]; then echo "   already up"; else
  wsl.exe -d Ubuntu-22.04 -- bash "$WROOT/scripts/nightshift/ns_backend.sh" > "$LOGS/backend_start.log" 2>&1 < /dev/null
  echo "   health: $(up http://127.0.0.1:6987/api/health)"
fi

echo "3/5 Graftcode gateways (WSL :8090 UI surface, :8092 AI/MCP surface)"
if [ "$(up http://127.0.0.1:8090/status)" = 200 ] && [ "$(up http://127.0.0.1:8092/status)" = 200 ]; then echo "   already up"; else
  wsl.exe -d Ubuntu-22.04 -- bash -c "bash $WROOT/scripts/nightshift/ns_sync.sh && bash $WROOT/scripts/nightshift/ns_gateways.sh" > "$LOGS/gateways_start.log" 2>&1 < /dev/null
  tr -d '\0' < "$LOGS/gateways_start.log" | grep -E "up|NOT" | sed 's/^/   /'
fi

echo "4/5 Web console (Windows :6988, Graftcode on)"
if [ "$(up http://127.0.0.1:6988/)" = 200 ]; then echo "   already up"; else
  # Its own minimized window, so it keeps running after this terminal closes.
  cmd.exe /c start "Nightshift web" /min "$WINROOT\\scripts\\nightshift\\run_web.cmd"
  for i in $(seq 1 30); do sleep 2; [ "$(up http://127.0.0.1:6988/)" = 200 ] && break; done
  echo "   web: $(up http://127.0.0.1:6988/)"
fi

echo "5/5 Node Watcher (Node.js calling Python through Graftcode)"
WATCHERS=$(powershell.exe -NoProfile -Command "@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { \$_.CommandLine -like '*watch.mjs*' }).Count" 2>/dev/null | tr -dc '0-9')
if [ "${WATCHERS:-0}" -gt 0 ]; then
  echo "   already running"
else
  cmd.exe /c start "Nightshift Watcher" /min "$WINROOT\\scripts\\nightshift\\run_watcher.cmd"
  echo "   started in its own window (Nightshift Watcher)"
fi

echo
echo "Ready: open http://127.0.0.1:6988   (More > Mesh shows the Graftcode view)"
echo "Live alert:  node $WINROOT\\scripts\\nightshift\\inject_alert.mjs 203.0.113.17 fin-ws-043"
