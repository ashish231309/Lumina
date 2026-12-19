#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source ./.env
  set +a
fi

if [[ -z "${LUMINA_PASSWORD:-}" || "${LUMINA_PASSWORD}" == replace-* ]]; then
  echo "Set a strong LUMINA_PASSWORD in .env before deploying." >&2
  exit 1
fi
if ! command -v python3 >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "python3 and npm are required." >&2
  exit 1
fi
if ! command -v unshare >/dev/null 2>&1 || ! command -v mount >/dev/null 2>&1; then
  echo "The util-linux unshare and mount utilities are required for the Python sandbox." >&2
  exit 1
fi
if ! unshare -Urn true >/dev/null 2>&1; then
  echo "Linux user/network namespaces are unavailable. Python execution will remain disabled; enable unprivileged user namespaces before deploying." >&2
  exit 1
fi
if command -v ss >/dev/null 2>&1 && ss -ltn | grep -Eq ':8000[[:space:]]'; then
  echo "Port 8000 is already in use. Stop the old Lumina preview/server after identifying its PID, then rerun this script." >&2
  exit 1
fi

export LUMINA_DATA_DIR="${LUMINA_DATA_DIR:-$HOME/.lumina-data}"
mkdir -p "$LUMINA_DATA_DIR"

if [[ ! -x .venv/bin/python ]]; then
  python3 -m venv .venv
fi
.venv/bin/pip install --disable-pip-version-check -r backend/requirements.txt
npm ci
npm run build

PID_FILE="$LUMINA_DATA_DIR/lumina-server.pid"
LOG_FILE="$LUMINA_DATA_DIR/lumina-server.log"
nohup .venv/bin/uvicorn backend.main:app --host 0.0.0.0 --port 8000 >"$LOG_FILE" 2>&1 &
SERVER_PID=$!
echo "$SERVER_PID" > "$PID_FILE"

for _ in {1..30}; do
  if curl -fsS http://127.0.0.1:8000/api/health >/dev/null 2>&1; then
    echo "Lumina is running on private port 8000 (PID $SERVER_PID)."
    echo "Data: $LUMINA_DATA_DIR"
    echo "Log: $LOG_FILE"
    exit 0
  fi
  sleep 1
done

echo "Lumina did not become healthy. Check $LOG_FILE" >&2
kill "$SERVER_PID" >/dev/null 2>&1 || true
exit 1
