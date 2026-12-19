#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
HOST="127.0.0.1"
PORT="8000"

for arg in "$@"; do
  case "$arg" in
    --lan) HOST="0.0.0.0" ;;
    --port=*) PORT="${arg#*=}" ;;
  esac
done

exec python3 "$ROOT_DIR/server/local_server.py" --host "$HOST" --port "$PORT"
