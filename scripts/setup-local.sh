#!/usr/bin/env bash
# One-time setup for running Mercury locally with the AI tools (habit model + Explain).
#   ./scripts/setup-local.sh
# Creates backend/.venv if needed, installs the backend, the local extras (torch, maia2) and the
# frontend, and downloads Maia-2's blitz weights (~280 MB, checksum-verified) into ml/maia2_models.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -z "${PYTHON:-}" ]; then   # macOS's own python3 is 3.9: prefer a newer one when installed
  for candidate in python3.13 python3.12 python3.11 python3.10 python3; do
    if command -v "$candidate" >/dev/null; then PYTHON=$candidate; break; fi
  done
fi
PY=${PYTHON:-python3}
if ! "$PY" -c 'import sys; sys.exit(sys.version_info < (3, 10))'; then
  echo "Needs Python 3.10 or newer; $PY is $($PY --version 2>&1). Install one (brew install python@3.12) or set PYTHON=..." >&2
  exit 1
fi
if [ ! -d backend/.venv ]; then
  echo "Creating backend/.venv with $($PY --version)"
  "$PY" -m venv backend/.venv
fi
source backend/.venv/bin/activate
python -m pip install -q --upgrade pip
pip install -q -r backend/requirements.txt -r backend/requirements-local.txt
# maia2 pins a pyzstd that doesn't load on Python 3.13+; its real dependencies are in requirements-local.txt.
pip install -q --no-deps maia2==0.10.0

python - <<'PY'
import hashlib, sys
sys.path.insert(0, "backend")
from services import personal
personal._base("blitz")    # copies the config and downloads the weights on first run
weights = personal.MAIA2_DIR / "blitz_model.pt"
digest = hashlib.sha256(weights.read_bytes()).hexdigest()
assert digest == "5090d5d0d49dc29787c08d13febbed5b2da81a18c2ddcd8a90070cd3b43c44b2", f"unexpected checksum {digest}"
print(f"Maia-2 blitz weights OK ({weights}), running on {personal._device()}")
PY

(cd frontend && npm ci --no-audit --no-fund --silent)   # exactly the lockfile, never rewrites it

if ! grep -qs '^OPENAI_API_KEY=' backend/.env; then
  echo
  echo "Last step for the Explain button: add your key to backend/.env (gitignored):"
  echo "  OPENAI_API_KEY=sk-..."
fi
echo "Done. Start everything with ./scripts/local.sh"
