#!/usr/bin/env bash
#
# Stops the blockchain side and gives the memory back to the Mac.
# The ledger is kept; ./services/blockchain/start.sh starts it again.

set -euo pipefail
cd "$(dirname "$0")"
pkill -f "anchor-service/src/index.js" 2>/dev/null && echo "==> Anchoring service stopped." || true
if colima status >/dev/null 2>&1; then
  ./network/network.sh stop >/dev/null && echo "==> Ledger stopped (data kept)."
  colima stop >/dev/null 2>&1 && echo "==> Colima stopped."
fi
echo "Done."
