#!/usr/bin/env bash
echo "procs: $(pgrep -f gg-root/usr/bin/gg | tr '\n' ' ') backend: $(pgrep -f 'uvicorn services.api.main' | head -1)"
for f in gg1 gg2; do echo "== $f"; sed -E 's/\x1b\[[0-9;]*m//g; s/eyJ[A-Za-z0-9_.-]{20,}/<redacted>/g' ~/logs/$f.log 2>/dev/null | grep -v '^ *[|\_/]' | grep -v '^$' | tail -8 | cut -c1-250; done
for p in 6987 8090 8092; do echo "port $p: $(curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:$p/status)"; done
