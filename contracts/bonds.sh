#!/usr/bin/env bash
# Post bond terms (run daily: the price expires after 24h). usage: bonds.sh <bOHM per ETH> <discount %> <vest days> <max bOHM per bond>
set -euo pipefail; cd "$(dirname "$0")"; for f in deployer.env "$HOME/.bohm/deployer.env"; do [ -f "$f" ] && . "$f"; done
: "${PK:?}" "${RESERVE_ADDR:?}"
cast send "$RESERVE_ADDR" 'setBondTerms(bool,uint256,uint256,uint256,uint256)' true "$(cast to-wei "$1")" "$(($2 * 100))" "$(($3 * 86400))" "$(cast to-wei "$4")" --rpc-url "${RPC_URL:-https://base-rpc.publicnode.com}" --private-key "$PK"
