#!/usr/bin/env bash
. /mnt/d/Projects/GraftCode_hackathon/sentinelmesh/scripts/nightshift/ns_env.sh
cd ~/nightshift
PYTHONPATH=$PWD ~/nightshift-venv/bin/python scripts/generate_sample_data.py --count 60 --cases 8 --api --url http://127.0.0.1:6987 2>&1 | tail -15
echo "--- counts"
curl -s -m 10 "http://127.0.0.1:6987/api/findings?limit=1" | python3 -c "import sys,json; d=json.load(sys.stdin); print('findings total', d.get('total'))"
curl -s -m 10 "http://127.0.0.1:6987/api/cases?limit=1" | python3 -c "import sys,json; d=json.load(sys.stdin); print('cases total', d.get('total'))"
