#!/usr/bin/env bash
#
# Starts the whole blockchain side with one command:
#   1. Colima (Docker)   2. the Fabric audit ledger   3. the anchoring service
#
#   ./services/blockchain/start.sh
#
# Leave this terminal open: it shows the anchoring service's log.
# Press Ctrl+C to stop anchoring; then ./services/blockchain/stop.sh frees the memory.

set -euo pipefail
cd "$(dirname "$0")"

if ! colima status >/dev/null 2>&1; then
  echo "==> Starting Colima (Docker)..."
  colima start --cpu 2 --memory 2 --disk 20 --vm-type vz --mount-type virtiofs >/dev/null
fi

echo "==> Starting the audit ledger..."
./network/network.sh up >/dev/null
echo "    Ledger running (platform + Health Authority peers)."

cd anchor-service
if [ ! -d node_modules ]; then
  echo "==> Installing the anchoring service (first time only)..."
  npm install --no-audit --no-fund >/dev/null
fi
echo "==> Anchoring service running. Leave this window open; Ctrl+C to stop."
exec node "$PWD/src/index.js"
