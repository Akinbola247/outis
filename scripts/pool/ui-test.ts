// Two people in two browsers: one asks somebody to pay, the other opens the link and pays. On a private copy of BSC testnet, with
// a direct connection instead of the mixnet. Everything else is real. Usage: pnpm e2e:pay [folder for screenshots]
import { spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { testProvider } from '../../apps/gateway/src/providers.ts';
import { startGateway } from '../../apps/gateway/src/server.ts';
import { env, load, type Deployment } from '../lib/networks.ts';
import { ANVIL, d as pool, start, stop } from './copy.ts';

const root = new URL('../../', import.meta.url), dist = new URL('build/ui-test/', root).pathname, HOME = 'http://localhost:18757', shots = process.argv[2], v = load<Deployment>('bsc-testnet')!, t0 = Date.now();
const log = (m: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}  ${m}`), check = (ok: boolean, what: string) => { log(`${ok ? 'ok   ' : 'WRONG'} ${what}`); if (!ok) throw new Error(what); };
if (spawnSync('pnpm', ['--filter', '@outis/web', 'exec', 'vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'inherit', env: { ...process.env, VITE_DIRECT: '1' } }).status) process.exit(1);
const running: ChildProcess[] = [], browser = await chromium.launch({ channel: 'chrome', headless: true }), broken: string[] = [], pages: Page[] = [];
let code = 1;
try {
  const pub = await start(running); log('A copy of testnet, with the pool’s services');
  await startGateway({ port: 18757, database: ':memory:', rpcUrl: ANVIL, chainId: 97, vault: v.vault, funder: v.funder, fromBlock: await pub.getBlockNumber(), operatorKey: env('OPERATOR_KEY'), noteSigningKey: env('NOTE_SIGNING_KEY'),
    provider: testProvider(env('OPERATOR_KEY')), scanMs: 1000, logRange: 1000n, zcash: null, web: dist, log: (m) => log(`gateway: ${m}`), practicePerDay: 10, pool: { asp: pool.aspUrl, relayer: pool.relayerUrl } });
  const device = async () => {
    const c = await browser.newContext({ viewport: { width: 1280, height: 860 } }); await c.grantPermissions(['clipboard-read', 'clipboard-write']);
    await c.route('**/config.json', async (r) => { const a = await (await r.fetch()).json(); await r.fulfill({ json: { ...a, gatewayUrl: HOME, rpcUrl: ANVIL, pool: { ...pool, aspUrl: `${HOME}/pool/asp`, relayerUrl: `${HOME}/pool/relayer` } } }); });
    const p = await c.newPage(); p.setDefaultTimeout(40_000); p.on('pageerror', (e) => broken.push(e.message)); pages.push(p); return p;
  };
  const shot = async (p: Page, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.waitForTimeout(300); await p.screenshot({ path: `${shots}/${name}.png` }); } };
  /** The copy fetches the pool's state from testnet as it is needed, which can take longer than the relayer waits. A person would press the button too. */
  const until = async (p: Page, done: () => Promise<boolean>) => { for (const end = Date.now() + 150_000; !(await done());) { if (Date.now() > end) throw new Error('Took too long'); const b = p.getByRole('button', { name: 'Try again' }).first(); if (await b.isVisible()) await b.click().catch(() => {}); await p.waitForTimeout(500); } };

  const me = await device(); await me.goto(HOME); await me.getByRole('button', { name: 'Sign in', exact: true }).click(); await me.getByText('Pay with crypto').click();
  await me.getByText('Ask someone else to pay').click(); await shot(me, 'pay-1-ways'); await me.getByText('$1', { exact: true }).click(); await me.getByRole('button', { name: 'Continue', exact: true }).click();
  await me.getByText('Send this link to whoever pays').waitFor(); await shot(me, 'pay-2-link'); const link = await me.locator('dialog[open] .copy code').innerText();
  await me.reload(); await me.locator('.progress').getByText('waiting for somebody to pay').waitFor(); check(true, 'the link is still waited for after a reload');

  const them = await device(); await them.goto(link); await them.getByText('Somebody asks you to pay for $1.00').waitFor(); await shot(them, 'pay-3-asked'); check(!them.url().includes('#'), 'the request leaves the address bar');
  await them.getByRole('button', { name: 'Pay with BNB' }).click(); await them.locator('dialog[open]').getByText(/0x[0-9a-fA-F]{40}/).first().waitFor(); await shot(them, 'pay-4-paying');
  const to = (await them.locator('dialog[open]').innerText()).match(/0x[0-9a-fA-F]{40}/)![0] as `0x${string}`, wei = await them.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('/purse'))!)!).funding.need.wei as string);
  await pub.request({ method: 'anvil_setBalance' as never, params: [to, `0x${BigInt(wei).toString(16)}`] as never }); log(`The payer sends ${Number(wei) / 1e18} BNB`);
  await until(them, () => them.getByText('Paid $1.00 for somebody').isVisible()); check(true, 'paid from inside the pool'); await them.waitForTimeout(500); check(!await them.locator('dialog[open]').count(), 'and nothing covers the message that says so'); await shot(them, 'pay-5-paid');
  await until(me, async () => (await me.locator('aside .purse b').textContent())!.startsWith('$1.00')); check(true, 'the balance arrives in the other browser, which never had any BNB'); await shot(me, 'pay-6-arrived');
  check(!broken.length, `no errors in the page ${broken.join(' | ')}`);
  code = 0;
} catch (e) { console.error(e); for (const [i, p] of pages.entries()) { if (shots) await p.screenshot({ path: `${shots}/pay-failed-${i}.png` }).catch(() => {}); console.log((await p.locator('body').innerText().catch(() => '')).slice(0, 700)); } } finally { stop(running); process.exit(code); }
