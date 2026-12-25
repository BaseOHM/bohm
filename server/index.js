// BaseOHM: static site + read-only API. Every number is read from Base; this server holds no funds, no keys and no ledger.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'client');
const PORT = process.env.PORT || 8406;
const NET = process.env.CHAIN === 'sepolia'
  ? { chainId: 84532, name: 'Base Sepolia', rpc: 'https://base-sepolia-rpc.publicnode.com', explorer: 'https://sepolia.basescan.org' }
  : { chainId: 8453, name: 'Base', rpc: 'https://base-rpc.publicnode.com', explorer: 'https://basescan.org' };
const CHAIN = { ...NET, rpc: process.env.RPC_URL || NET.rpc, chainId: Number(process.env.CHAIN_ID || NET.chainId) };
const RESERVE = (process.env.RESERVE_ADDR || (process.env.CHAIN === 'sepolia' ? '' : '0x84e29decf8e8cebe8e678d909c2adf4a3b2de6f3')).toLowerCase();
let BOHM = (process.env.BOHM_ADDR || (RESERVE || process.env.CHAIN === 'sepolia' ? '' : '0x023a1e63cf3fbccbcd4ac963cc5ed46da07acccc')).toLowerCase(); // with a reserve set, the token is read from it

const config = () => ({
  chainId: CHAIN.chainId, chainName: CHAIN.name, rpcUrl: process.env.PUBLIC_RPC_URL || (process.env.CHAIN_ID ? CHAIN.rpc : NET.rpc), explorer: CHAIN.explorer,
  reserve: RESERVE, mint: BOHM, x: process.env.X_URL || 'https://x.com/BaseChainOHM', github: process.env.GITHUB_URL || 'https://github.com/BaseOHM/bohm',
});

// ---------- JSON-RPC (reads go out as one batch) ----------
let rid = 0;
async function batch(calls) {
  const body = calls.map(([method, params]) => ({ jsonrpc: '2.0', id: ++rid, method, params }));
  const r = await fetch(CHAIN.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error((j.error && j.error.message) || 'rpc');
  const by = new Map(j.map((x) => [x.id, x]));
  return body.map((b) => { const x = by.get(b.id); if (!x || x.error) throw new Error((x && x.error && x.error.message) || 'rpc'); return x.result; });
}
const rpc = async (m, p) => (await batch([[m, p]]))[0];
const pad = (h) => String(h).replace(/^0x/, '').padStart(64, '0');
const enc = (sel, ...a) => '0x' + sel + a.map(pad).join('');
const read = (to, data) => ['eth_call', [{ to, data }, 'latest']];
const big = (h) => BigInt(!h || h === '0x' ? 0 : h);
const S = {
  staked: '0b76619b', free: '1370128e', rate: '2c4e722e', index: '2986c0e5', epochNumber: 'f4145a83', nextEpoch: 'aea0e78b',
  bondOwed: '9233bcaa', bondsOpen: '4b58c535', bondPrice: 'd7ccfb0b', discountBps: '6c1f5633', vestSeconds: '8f77b8c8',
  maxPayout: 'e0176de8', priceUpdatedAt: 'b11c4eec', treasury: '61d027b3', nextReward: '6da4fe26', startBlock: '48cd4cb1', bohm: 'aa95fc94',
};
const F = { balanceOf: '70a08231', claimable: '402914f5', totalSupply: '18160ddd', bondsOf: '9570370f', heldUntil: '1d42f2a6' };
const T = {
  stake: '0x1449c6dd7851abc30abf37f57715f492010519147cc2652fbc38202c18a6ee90',
  unstake: '0x7fc4727e062e336010f2c282598ef5f14facb3de68cf8195c2f23e1454b2b74e',
  bond: '0xc579ae8f1f1c8088cfef60c0d3a6a4c68b47eae33a2546e5c1fa54a3d82e6829',
  claim: '0xd8138f8a3f377c5259ca548e70e4c2de94f129f5a11036a15b69513cba2b426a',
};
const num = (b) => Number(b) / 1e18;
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);

// ---------- event index: shares per staker + tape, rebuilt from the contract's own start block ----------
const shares = new Map(); let tape = [], cursor = null, indexed = false, scanning = false;
async function scan(head, start) {
  if (scanning) return; scanning = true;
  try {
    if (cursor == null) cursor = start;
    while (cursor <= head) {
      const to = Math.min(head, cursor + 9999);
      const logs = await rpc('eth_getLogs', [{ address: RESERVE, fromBlock: '0x' + cursor.toString(16), toBlock: '0x' + to.toString(16), topics: [Object.values(T)] }]);
      for (const l of logs) {
        const who = '0x' + l.topics[1].slice(-40), w = (i) => BigInt('0x' + (l.data.slice(2 + i * 64, 66 + i * 64) || '0'));
        const e = { w: short(who), block: Number(l.blockNumber), tx: l.transactionHash };
        if (l.topics[0] === T.stake) { e.type = 'stake'; e.amount = num(w(0)); shares.set(who, (shares.get(who) || 0n) + w(1)); }
        else if (l.topics[0] === T.unstake) { e.type = 'unstake'; e.amount = num(w(0)); shares.set(who, (shares.get(who) || 0n) - w(1)); }
        else if (l.topics[0] === T.bond) { e.type = 'bond'; e.eth = num(w(0)); e.amount = num(w(1)); }
        else { e.type = 'claim'; e.amount = num(w(0)); }
        tape.unshift(e);
      }
      tape = tape.slice(0, 25); cursor = to + 1;
    }
    indexed = true;
    const need = tape.filter((e) => !e.t);
    if (need.length) { const b = await batch(need.map((e) => ['eth_getBlockByNumber', ['0x' + e.block.toString(16), false]])); need.forEach((e, i) => (e.t = Number(b[i].timestamp) * 1000)); }
  } catch (e) { console.error('scan', e.message); } finally { scanning = false; }
}

// ---------- prices (cached) ----------
const px = { eth: 0, bohm: 0, mcap: 0, at: 0 };
async function prices() {
  if (Date.now() - px.at < 30000) return px; px.at = Date.now();
  const get = async (u) => (await fetch(u, { signal: AbortSignal.timeout(6000) })).json();
  try { px.eth = +(await get('https://api.coinbase.com/v2/prices/ETH-USD/spot')).data.amount || px.eth; } catch (_) {}
  if (BOHM && CHAIN.chainId === 8453) {
    try { const p = ((await get('https://api.dexscreener.com/latest/dex/tokens/' + BOHM)).pairs || []).filter((x) => x.chainId === 'base' && x.baseToken.address.toLowerCase() === BOHM).sort((a, b) => ((b.liquidity || {}).usd || 0) - ((a.liquidity || {}).usd || 0))[0]; if (p) { px.bohm = +p.priceUsd || 0; px.mcap = +(p.marketCap || p.fdv) || 0; } } catch (_) {}
  }
  return px;
}

// ---------- metrics ----------
let M = null, mAt = 0, busy = null;
function metrics() {
  if (M && Date.now() - mAt < 5000) return M;
  if (busy) return M || busy;
  busy = build().finally(() => (busy = null));
  if (M) { busy.catch((e) => console.error('metrics', e.message)); return Date.now() - mAt < 30000 ? M : busy; }
  return busy;
}
async function build() {
  if (!RESERVE) { const P = await prices(); mAt = Date.now(); return (M = { live: false, chain: CHAIN.name, mint: BOHM, price: P.bohm, marketCap: P.mcap }); }
  if (!BOHM) BOHM = '0x' + (await rpc(...read(RESERVE, '0x' + S.bohm))).slice(-40);
  const keys = Object.keys(S);
  const [res, P] = await Promise.all([batch([...keys.map((k) => read(RESERVE, '0x' + S[k])), ['eth_getBlockByNumber', ['latest', false]], read(BOHM, enc(F.balanceOf, RESERVE)), read(BOHM, '0x' + F.totalSupply)]), prices()]);
  const v = {}; keys.forEach((k, i) => (v[k] = big(res[i])));
  const [blk, heldH, supH] = res.slice(keys.length);
  const now = Number(blk.timestamp), head = Number(blk.number), treasury = '0x' + pad(v.treasury.toString(16)).slice(-40);
  const treEth = num(big(await rpc('eth_getBalance', [treasury, 'latest'])));
  const sc = scan(head, Number(v.startBlock)); // the first full index runs in the background; later passes are short, so wait for them
  if (indexed) await Promise.race([sc, new Promise((r) => setTimeout(r, 3000))]);
  const list = [...shares].filter((x) => x[1] > 0n).sort((a, b) => (b[1] > a[1] ? 1 : -1));
  const rate = Number(v.rate) / 1e6, rebaseSec = 28800, staked = num(v.staked), free = num(v.free), sup = num(big(supH));
  const bondPerEth = num(v.bondPrice), disc = Number(v.discountBps) / 10000, fresh = now <= Number(v.priceUpdatedAt) + 86400;
  M = {
    live: true, chain: CHAIN.name, block: head, now, reserve: RESERVE, mint: BOHM, treasuryAddr: treasury,
    rate, rebaseSec, apy: free > 0 ? (Math.pow(1 + rate, 1095) - 1) * 100 : 0, index: num(v.index), epoch: Number(v.epochNumber), nextRebaseIn: Math.max(0, Number(v.nextEpoch) - now),
    totalStaked: staked, free, held: num(big(heldH)), bondOwed: num(v.bondOwed), nextReward: num(v.nextReward), supply: sup, stakingRatio: sup ? staked / sup : 0,
    runwayDays: staked * rate > 0 ? Math.log(1 + free / staked) / Math.log(1 + rate) / 3 : null, // compounding, if nobody else joins
    maxGrowth: staked > 0 ? 1 + free / staked : null,
    treasuryEth: treEth, treasury: treEth * P.eth, price: P.bohm, marketCap: P.mcap || P.bohm * sup,
    bonds: [{ open: v.bondsOpen === 1n && fresh && bondPerEth > 0, discount: disc, bohmPerEth: bondPerEth, marketPerEth: bondPerEth * (1 - disc), price: bondPerEth && P.eth ? P.eth / bondPerEth : 0, vestDays: Number(v.vestSeconds) / 86400, maxPayout: num(v.maxPayout) }],
    indexed, stakers: list.length,
    leaderboard: indexed ? list.slice(0, 8).map(([a, s]) => { const x = num((s * v.index) / 10n ** 18n); return { wallet: short(a), staked: x, share: staked ? x / staked : 0 }; }) : [],
    tape,
  };
  mAt = Date.now(); return M;
}

async function account(w) {
  if (!RESERVE || !/^0x[0-9a-fA-F]{40}$/.test(w)) return { error: 'bad wallet' };
  const m = await metrics();
  const r = await batch([read(RESERVE, enc(F.balanceOf, w)), read(BOHM, enc(F.balanceOf, w)), read(RESERVE, enc(F.claimable, w)), read(RESERVE, enc(F.bondsOf, w)), read(RESERVE, enc(F.heldUntil, w)), ['eth_getBalance', [w, 'latest']], ['eth_getBlockByNumber', ['latest', false]]]);
  const now = Number(r[6].timestamp), d = r[3].slice(2), n = d.length >= 128 ? Number(BigInt('0x' + d.slice(64, 128))) : 0, bonds = [];
  for (let i = 0; i < n && i < 100; i++) {
    const g = (k) => BigInt('0x' + d.slice(128 + i * 256 + k * 64, 192 + i * 256 + k * 64));
    const payout = num(g(0)), claimed = num(g(1)), start = Number(g(2)), end = Number(g(3)), pct = end > start ? Math.min(1, Math.max(0, (now - start) / (end - start))) : 1;
    if (claimed < payout) bonds.push({ payout, claimed, pct, claimable: Math.max(0, payout * pct - claimed), end });
  }
  // exact wei strings go to the MAX button, so nothing is lost to float rounding
  return { staked: num(big(r[0])), stakedWei: big(r[0]).toString(), index: m.index, wallet: num(big(r[1])), walletWei: big(r[1]).toString(), claimable: num(big(r[2])), eth: num(big(r[5])), heldFor: Math.max(0, Number(big(r[4])) - now), bonds };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const PAGES = { '/': '/landing.html', '/app': '/app.html', '/docs': '/docs.html' };
const json = (res, o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };

http.createServer(async (req, res) => {
  let url; try { url = new URL(req.url, 'http://x'); url.pathname = decodeURIComponent(url.pathname); } catch (_) { res.writeHead(400); return res.end(); }
  try {
    if (url.pathname === '/api/config') return json(res, config());
    if (url.pathname === '/api/metrics') return json(res, await metrics());
    if (url.pathname === '/api/account') return json(res, await account(url.searchParams.get('w') || ''));
  } catch (e) { console.error(url.pathname, e.message); return json(res, { error: 'Base is not answering, retrying' }, 502); }
  const file = path.normalize(path.join(ROOT, PAGES[url.pathname] || url.pathname));
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': /vendor|\.woff2/.test(file) ? 'public, max-age=604800' : 'no-cache' });
    res.end(buf);
  });
}).listen(PORT, () => console.log(`BaseOHM on http://localhost:${PORT} (${CHAIN.name})`));
