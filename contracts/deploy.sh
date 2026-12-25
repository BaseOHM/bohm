#!/usr/bin/env bash
# Deploy BaseOHMReserve. Needs: PK (deployer key, from a gitignored .env), BOHM_ADDR, TREASURY. Optional: RPC_URL, RATE (millionths per epoch).
set -euo pipefail; cd "$(dirname "$0")"; for f in deployer.env "$HOME/.bohm/deployer.env"; do [ -f "$f" ] && . "$f"; done
: "${PK:?}" "${BOHM_ADDR:?}" "${TREASURY:?}"
forge create src/BaseOHMReserve.sol:BaseOHMReserve --broadcast --rpc-url "${RPC_URL:-https://base-rpc.publicnode.com}" --private-key "$PK" --constructor-args "$BOHM_ADDR" "$TREASURY" "${RATE:-10000}"
echo "Next: send reward bOHM to the contract, set RESERVE_ADDR on the server, then run bonds.sh"
