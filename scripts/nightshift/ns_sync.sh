#!/usr/bin/env bash
# Copy the repo (minus web client) from the Windows drive to WSL's native FS (9P is too slow to run from).
set -e
mkdir -p ~/nightshift
tar -C /mnt/d/Projects/GraftCode_hackathon/sentinelmesh --exclude=./.git --exclude=./clients --exclude=node_modules --exclude='__pycache__' --exclude='.graftcode' -cf - . | tar -C ~/nightshift -xf -
echo "synced to ~/nightshift"
