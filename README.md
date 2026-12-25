# BaseOHM ($bOHM)

An OHM (3,3) fork on Base (chain 8453). Stake bOHM and it compounds every 8 hours; bond ETH for discounted, vesting bOHM. `BaseOHMReserve` holds every stake and bond payout, and the owner key cannot move either.

- `contracts/`: `BaseOHMReserve.sol`, tests (`forge test`), `deploy.sh`, `bonds.sh`
- `server/`: static site and a read-only API over Base. No keys, no funds, no ledger, no volume needed
- `client/`: the site
- `test/e2e.cjs`: drives the real app page with a test wallet on a local anvil (`npm i puppeteer-core`, then `anvil --port 8598 --chain-id 8453`)
- `brand/`: logo, banner, graphics and videos

Server env: `RESERVE_ADDR` (required to go live), `X_URL`, `GITHUB_URL`, `RPC_URL`, `CHAIN=sepolia` for testnet.

https://baseohm.xyz | https://x.com/BaseChainOHM
