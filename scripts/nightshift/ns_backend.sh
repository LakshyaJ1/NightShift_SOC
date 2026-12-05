#!/usr/bin/env bash
# Migrate DB (idempotent) and start the Vigil/Nightshift backend on :6987
. /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/scripts/nightshift/ns_env.sh
# Nightshift AI provider for the REST fallback routes (same key the gateways use)
set -a; [ -f /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/.env.ai ] && . /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/.env.ai; set +a
mkdir -p ~/logs; cd ~/nightshift
PY=~/nightshift-venv/bin/python
pkill -f "uvicorn services.api.main:app" 2>/dev/null; sleep 1
PYTHONPATH=$PWD $PY -m core.upgrade 2>&1 | tail -5
PYTHONPATH=$PWD nohup ~/nightshift-venv/bin/uvicorn services.api.main:app --host 127.0.0.1 --port 6987 > ~/logs/backend.log 2>&1 &
for i in $(seq 1 45); do sleep 2; if curl -s -m 3 http://127.0.0.1:6987/api/health >/dev/null 2>&1; then echo "backend up after $((i*2))s"; curl -s -m 3 http://127.0.0.1:6987/api/health | head -c 200; echo; exit 0; fi; done
echo "backend NOT up; log tail:"; tail -25 ~/logs/backend.log
