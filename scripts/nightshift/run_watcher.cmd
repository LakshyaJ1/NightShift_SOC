@echo off
title Nightshift Watcher (Node.js, calls Python through Graftcode)
cd /d D:\Projects\GraftCode_hackathon\sentinelmesh\services\watcher
node watch.mjs 2>&1 | findstr /v /c:"GraftConfig" /c:"Added config" /c:"Retrieving config" /c:"Retrieved config" /c:"Adding config"
