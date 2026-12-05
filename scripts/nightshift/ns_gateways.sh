#!/usr/bin/env bash
# Start the three Graftcode gateways: UI surface (8090), AI/MCP surface (8092), Node intel (8094).
. /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/scripts/nightshift/ns_env.sh
set -a; . /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/.env.graftcode; [ -f /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/.env.ai ] && . /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/.env.ai; set +a
GG=~/tools/gg-root/usr/bin/gg
rm -rf ~/work/gg1/.graftcode ~/work/gg2/.graftcode
mkdir -p ~/logs ~/work/gg1 ~/work/gg2
UVPY=$HOME/.local/share/uv/python/cpython-3.12-linux-x86_64-gnu
pkill -9 -f "gg-root/usr/bin/gg" 2>/dev/null; sleep 1
# Python receivers need libpython + venv site-packages + repo root visible to the embedded interpreter
export HYPERTUBE_PYTHON_RUNTIME_PATH=$UVPY/lib/libpython3.12.so
export PYTHONHOME=$UVPY
export PYTHONPATH=$HOME/nightshift:$HOME/nightshift-venv/lib/python3.12/site-packages
export PATH="$HOME/nightshift-venv/bin:$PATH"
CORS="http://localhost:6988,http://127.0.0.1:6988,https://nightshift-soc.vercel.app"
(cd ~/work/gg1 && nohup $GG --modules ~/nightshift/services/graft_ops/ --runtime python --port 8090 --httpPort 8091 --corsAllowedOrigins "$CORS" > ~/logs/gg1.log 2>&1 &)
(cd ~/work/gg2 && nohup $GG --modules ~/nightshift/services/graft_ai/ --runtime python --port 8092 --httpPort 8093 --corsAllowedOrigins "$CORS" > ~/logs/gg2.log 2>&1 &)
for p in 8090 8092; do
  for i in $(seq 1 40); do sleep 2; if curl -s -m 3 http://127.0.0.1:$p/status >/dev/null 2>&1; then echo "gg on :$p up"; break; fi; [ $i = 40 ] && echo "gg on :$p NOT up"; done
done
for p in 8090 8092; do echo "== :$p npm: $(curl -s -m 5 http://127.0.0.1:$p/npm | head -c 220)"; done
