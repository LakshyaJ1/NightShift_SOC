@echo off
title Nightshift web console (Vite :6988, Graftcode on)
cd /d D:\Projects\GraftCode_hackathon\sentinelmesh\clients\web
set VITE_DEV_MODE=true
set VITE_USE_GRAFT=true
set VITE_GRAFT_HOST=ws://localhost:8090/ws
npx vite --host 127.0.0.1 --port 6988
