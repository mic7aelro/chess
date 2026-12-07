#!/usr/bin/env bash
# Run Mercury locally: backend on :8000 (with the habit model and Explain), frontend on :3000.
# Ctrl-C stops both. First time: ./scripts/setup-local.sh
set -euo pipefail
cd "$(dirname "$0")/.."

[ -d backend/.venv ] || { echo "Run ./scripts/setup-local.sh first."; exit 1; }
touch backend/.env

(cd backend && source .venv/bin/activate && exec uvicorn main:app --reload --port 8000 --env-file .env) &
trap 'trap - EXIT INT TERM; kill 0 2>/dev/null' EXIT INT TERM   # stop both servers (the whole process group)

# Point the frontend at this backend even if frontend/.env.local names the deployed one.
cd frontend && NEXT_PUBLIC_API_URL=http://localhost:8000 npm run dev
