// Drives the real app page with an injected test wallet against a local anvil (port 8598). node test/e2e.cjs
const { execFileSync, spawn } = require('child_process'), path = require('path');
const pp = require(process.env.PUPPETEER || 'puppeteer-core');
const RPC = 'http://127.0.0.1:8598', PORT = 8407, U = 'http://localhost:' + PORT;
const PK = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // anvil's published dev key
const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', USER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', TRE = '0x000000000000000000000000000000000000bEEF';
let id = 0, pass = 0; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rpc = async (method, params = []) => { const j = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })).json(); if (j.error) throw Error(j.error.message); return j.result; };
const cast = (...a) => execFileSync('cast', [...a, '--rpc-url', RPC], { encoding: 'utf8' }).trim();
const create = (c, ...args) => execFileSync('forge', ['create', c, '--broadcast', '--rpc-url', RPC, '--private-key', PK, ...(args.length ? ['--constructor-args', ...args] : [])], { cwd: path.join(__dirname, '../contracts'), encoding: 'utf8' }).match(/Deployed to: (\S+)/)[1];
const ok = (c, m, x = '') => { console.log((c ? 'ok   ' : 'FAIL ') + m, c ? '' : x); if (!c) process.exitCode = 1; else pass++; };
const call = async (to, sig, ...a) => BigInt(cast('call', to, sig, ...a).split(' ')[0]);
const E18 = 10n ** 18n;
setTimeout(() => { console.log('TIMEOUT'); process.exit(1); }, 100000).unref();
(async () => {
  const tre0 = BigInt(await rpc('eth_getBalance', [TRE, 'latest']));
  const T = create('src/MockBOHM.sol:MockBOHM', String(10n ** 27n)), R = create('src/BaseOHMReserve.sol:BaseOHMReserve', T, TRE, '10000');
  const own = (to, sig, ...a) => cast('send', to, sig, ...a, '--private-key', PK);
  own(T, 'transfer(address,uint256)', R, String(5n * 10n ** 25n)); own(T, 'transfer(address,uint256)', USER, String(1000000n * E18 + 7n));
  own(R, 'setBondTerms(bool,uint256,uint256,uint256,uint256)', 'true', String(10000000n * E18), '1000', '432000', String(20000000n * E18));
  const srv = spawn(process.execPath, [path.join(__dirname, '../server/index.js')], { env: { ...process.env, PORT, RPC_URL: RPC, CHAIN_ID: '8453', RESERVE_ADDR: R }, stdio: 'inherit' });
  const b = await pp.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new' });
  try {
    await wait(800); const p = await b.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); await p.setViewport({ width: 1440, height: 900 });
    await p.exposeFunction('__w', async (m, a) => { if (m === 'eth_accounts' || m === 'eth_requestAccounts') return [USER]; if (/^wallet_/.test(m)) return null; return rpc(m, a || []); });
    await p.evaluateOnNewDocument(() => { window.ethereum = { isCoinbaseWallet: true, on() {}, request: ({ method, params }) => window.__w(method, params) }; });
    const txt = (s) => p.$eval(s, (e) => e.textContent), click = (s) => p.$eval(s, (e) => e.click());
    const type = (s, v) => p.$eval(s, (e, v) => { e.value = v; e.dispatchEvent(new Event('input')); }, v);
    const until = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await f()) return true; } catch (_) {} await wait(200); } return false; };
    await p.goto(U + '/app#stake', { waitUntil: 'load' });
    await until(async () => (await txt('#caV')).startsWith('0x')); ok((await txt('#mApy')) === '5,393,817%', 'live APY read from chain', await txt('#mApy'));
    ok(/^[\d.]+ (days|yr|h)$|^—$/.test(await txt('#mRunway')), 'reward runway shown', await txt('#mRunway')); await click('#connectBtn'); await until(() => p.$('.wbox2 button')); ok(/Coinbase Wallet.*detected/.test(await txt('.wbox2')), 'Coinbase Wallet offered first'); await click('.wbox2 button');
    ok(await until(async () => /1\.00M/.test(await txt('#yBalance'))), 'wallet balance shown', await txt('#yBalance'));
    await type('#stakeAmt', '999999'); await click('#stakeBtn'); ok(/Minimum stake is 1,000,000/.test(await txt('#toast')), 'stake under 1M refused');
    await click('#stakeMax'); ok((await p.$eval('#stakeAmt', (e) => e.value)) === '1000000.000000000000000007', 'Max is exact to the wei'); await click('#stakeBtn');
    ok(await until(async () => (await call(R, 'balanceOf(address)(uint256)', USER)) > 999999n * E18), 'approve + stake from the page');
    ok((await call(T, 'allowance(address,address)(uint256)', USER, R)) === 0n, 'approval was for the exact amount, none left over');
    ok(await until(async () => /Unstaking opens in/.test(await txt('#heldNote'))), 'hold countdown shown');
    await rpc('evm_increaseTime', [28801]); await rpc('evm_mine');
    ok(await until(async () => (await p.$eval('#rebaseBtn', (e) => e.style.display)) === ''), 'rebase button appears when due'); await click('#rebaseBtn');
    ok(await until(async () => (await call(R, 'balanceOf(address)(uint256)', USER)) > 1009999n * E18), 'rebase paid 1%');
    await p.evaluate(() => (location.hash = 'bond')); await until(() => p.$('#bondAmt_eth')); await type('#bondAmt_eth', '0.5'); ok(/5\.56M/.test(await txt('#bondOut_eth')), 'bond quote', await txt('#bondOut_eth')); await click('[data-bond]');
    ok(await until(async () => BigInt(await rpc('eth_getBalance', [TRE, 'latest'])) - tre0 >= E18 / 2n), 'bond ETH reached the treasury');
    await rpc('evm_increaseTime', [500000]); await rpc('evm_mine');
    ok(await until(async () => !!(await p.$('#claimBtn')) && /5\.56M/.test(await txt('#claimBtn'))), 'bond fully vested in the app'); await click('#claimBtn');
    ok(await until(async () => (await call(T, 'balanceOf(address)(uint256)', USER)) > 5555555n * E18), 'claim paid');
    await p.evaluate(() => (location.hash = 'stake')); await click('#segUnstake'); await until(async () => /^\s*$/.test(await txt('#heldNote'))); await click('#stakeMax'); await click('#stakeBtn');
    ok(await until(async () => (await call(R, 'sharesOf(address)(uint256)', USER)) === 0n), 'unstake all from the page');
    const m = await (await fetch(U + '/api/metrics')).json(); await wait(5500); const m2 = await (await fetch(U + '/api/metrics')).json(); await wait(600); const m3 = await (await fetch(U + '/api/metrics')).json();
    ok(m3.tape.length === 4 && m3.stakers === 0, 'tape and staker index match', JSON.stringify([m3.tape.length, m3.stakers]));
    ok((await call(T, 'balanceOf(address)(uint256)', R)) >= (await call(R, 'staked()(uint256)')) + (await call(R, 'bondOwed()(uint256)')), 'contract solvent');
    { const s = 45e6, f = 1e7, r = 0.01, days = Math.log(1 + f / s) / Math.log(1 + r) / 3; let st = s, fr = f, n = 0; while (fr > 0) { const x = Math.min(st * r, fr); st += x; fr -= x; n++; } ok(Math.abs(n / 3 - days) < 0.34, 'runway formula matches a rebase-by-rebase run', n / 3 + ' vs ' + days); }
    ok(!errs.length, 'no page errors', errs.join('; '));
    // leave a populated state for the screenshot
    cast('send', T, 'approve(address,uint256)', R, String(10n ** 27n), '--from', USER, '--unlocked'); cast('send', R, 'stake(uint256)', String(3000000n * E18), '--from', USER, '--unlocked');
    own(T, 'approve(address,uint256)', R, String(10n ** 27n)); own(R, 'stake(uint256)', String(42000000n * E18));
    cast('send', R, 'setBondTerms(bool,uint256,uint256,uint256,uint256)', 'true', String(10000000n * E18), '1000', '432000', String(20000000n * E18), '--private-key', PK); cast('send', R, 'bond(uint256)', '0', '--value', '1ether', '--from', USER, '--unlocked');
    if (process.argv[2]) { await p.goto(U + '/app', { waitUntil: 'load' }); await p.reload({ waitUntil: 'load' }); await wait(13000); await p.screenshot({ path: process.argv[2] }); }
  } catch (e) { ok(false, 'run', e.stack); } finally { await b.close(); srv.kill(); }
  console.log(pass + ' passed'); process.exit();
})();
