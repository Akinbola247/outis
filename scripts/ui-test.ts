// Walks through the real web app in Chrome, from the first click to the withdrawal, on a private copy of BSC testnet.
// Google and Stripe are stand-ins, the connection is direct instead of through the mixnet, and the RPC server is made to
// misbehave the way public ones do. Everything else is real. Usage: pnpm e2e:ui [folder for screenshots]
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { stripe } from '../apps/gateway/src/credit.ts';
import { testProvider } from '../apps/gateway/src/providers.ts';
import { startGateway } from '../apps/gateway/src/server.ts';
import { env, load, networks, type Deployment } from './lib/networks.ts';

const root = new URL('../', import.meta.url), shots = process.argv[2], d = load<Deployment>('bsc-testnet')!, dist = new URL('build/ui-test/', root).pathname;
const ANVIL = 'http://127.0.0.1:18745', RPC = 'http://localhost:18746', HOME = 'http://localhost:18747', SHOP = 'http://localhost:18748', CLIENT = 'test.apps.googleusercontent.com';
const t0 = Date.now(), log = (m: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}  ${m}`);
if (spawnSync('pnpm', ['--filter', '@outis/web', 'exec', 'vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: 'inherit', env: { ...process.env, VITE_DIRECT: '1' } }).status) process.exit(1);
log('Built the app');
const anvil = spawn('anvil', ['--port', '18745', '--silent', '--fork-url', process.env.RPC_URL ?? networks['bsc-testnet']!.rpcUrl, '--chain-id', '97', '--block-time', '1'], { stdio: 'ignore' });
const rpc = async (method: string, params: unknown[] = []) => (await (await fetch(ANVIL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json() as any).result;
for (let i = 0; !(await rpc('eth_chainId').catch(() => null)); i++) { if (i > 150) throw new Error('anvil did not start'); await new Promise((r) => setTimeout(r, 200)); }

// An RPC server with three habits of public ones: it loses an answer now and then, it can be a transaction behind, and now and
// then it names a wild gas price.
const faults = { lost: 0, behind: 0, gas: 0 }; let sent = 0;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
const proxy = createServer((q, r) => {
  let b = ''; q.on('data', (x) => { b += x; }).on('end', async () => {
    if (q.method === 'OPTIONS') return void r.writeHead(204, cors).end();
    const call = JSON.parse(b), a = await (await fetch(ANVIL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: b })).json() as any;
    if (call.method === 'eth_sendRawTransaction' && ++sent % 2 === 1) { faults.lost++; return void r.writeHead(502, cors).end('{}'); }
    if (call.method === 'eth_getTransactionCount' && Number(a.result) > 0 && faults.behind < 2) { faults.behind++; a.result = `0x${(Number(a.result) - 1).toString(16)}`; }
    if (call.method === 'eth_gasPrice' && ++faults.gas % 5 === 0) a.result = `0x${(BigInt(a.result) * 20n).toString(16)}`;
    r.writeHead(200, cors).end(JSON.stringify(a));
  });
}).listen(18746);

const orders = new Map<string, any>();
const shop = createServer((q, r) => {
  let b = ''; q.on('data', (x) => { b += x; }).on('end', () => {
    const [, first, , , id = `cs_${orders.size + 1}`] = q.url!.split('/');
    if (first === 'pay') { const o = orders.get(q.url!.split('/')[2]!); Object.assign(o, { status: 'complete', payment_status: 'paid' }); return void r.writeHead(302, { location: o.form.success_url }).end(); }
    if (q.method === 'POST') orders.set(id, { id, url: `${SHOP}/pay/${id}`, status: 'open', payment_status: 'unpaid', form: Object.fromEntries(new URLSearchParams(b)) });
    r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(orders.get(id)));
  });
}).listen(18748);
const google = await generateKeyPair('RS256');
const gw = await startGateway({ port: 18747, database: ':memory:', rpcUrl: ANVIL, chainId: 97, vault: d.vault, funder: d.funder, fromBlock: BigInt(await rpc('eth_blockNumber')), operatorKey: env('OPERATOR_KEY'), noteSigningKey: env('NOTE_SIGNING_KEY'),
  provider: testProvider(env('OPERATOR_KEY')), scanMs: 1000, logRange: 1000n, zcash: null, web: dist, log: (m) => log(`gateway: ${m}`),
  credit: { free: 250_000n, freePerDay: 100, open: true, stripe: stripe('sk_test_x', HOME, SHOP), google: { clientId: CLIENT, keys: createLocalJWKSet({ keys: [{ ...(await exportJWK(google.publicKey)), kid: 'k', alg: 'RS256' }] }) } } });

const browser = await chromium.launch({ channel: 'chrome', headless: true }), hosts = new Set<string>(), broken: string[] = [];
async function device(size = { width: 1280, height: 800 }) {
  const c = await browser.newContext({ viewport: size });
  c.on('request', (r) => { const u = new URL(r.url()); if (u.protocol.startsWith('http')) hosts.add(u.host); });
  await c.route('**/config.json', async (r) => { const a = await r.fetch(); await r.fulfill({ json: { ...await a.json(), gatewayUrl: HOME, rpcUrl: RPC, pool: null } }); });
  await c.route('https://accounts.google.com/**', async (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (q.get('scope') !== 'openid' || q.get('client_id') !== CLIENT) throw new Error('Unexpected Google request');
    const token = await new SignJWT({ nonce: q.get('nonce') }).setProtectedHeader({ alg: 'RS256', kid: 'k' }).setSubject('person-1').setIssuer('https://accounts.google.com').setAudience(CLIENT).setIssuedAt().setExpirationTime('1h').sign(google.privateKey);
    await r.fulfill({ status: 302, headers: { location: `${q.get('redirect_uri')}#state=${q.get('state')}&id_token=${token}` } });
  });
  const p = await c.newPage();
  p.setDefaultTimeout(40_000);
  p.on('pageerror', (e) => broken.push(e.message));
  return { c, p };
}
const shot = async (p: Page, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.waitForTimeout(250); await p.screenshot({ path: `${shots}/${name}.png` }); } };
const dollars = async (p: Page) => (await p.locator('aside .purse b').textContent())!;
const balance = (p: Page, want: string) => p.waitForFunction((w) => document.querySelector('aside .purse b')?.textContent === w, want);
const ask = async (p: Page, q: string) => { await p.getByLabel('Your question').fill(q); await p.keyboard.press('Enter'); await p.locator('article').last().locator('.slip').waitFor(); };
const check = (ok: boolean, what: string) => { log(`${ok ? 'ok   ' : 'WRONG'} ${what}`); if (!ok) throw new Error(what); };
let current: { c: BrowserContext; p: Page } | undefined;
try {
  const one = current = await device(), { p } = one;
  await p.goto(HOME); await p.getByText('Ask as nobody.').waitFor(); await shot(p, '1-welcome'); if (shots) { await p.setViewportSize({ width: 390, height: 800 }); await shot(p, '1-welcome-phone'); await p.setViewportSize({ width: 1280, height: 800 }); }
  check(await p.getByRole('button', { name: 'Continue with Google' }).count() === 0, 'the landing page asks nobody to sign in');
  await p.getByLabel('Type something you would never tell a chatbot').fill('typed before signing in'); await p.getByRole('button', { name: 'Sign in', exact: true }).click(); await p.getByText('Come in, nobody.').waitFor(); await shot(p, '1-sign-in'); if (shots) { await p.setViewportSize({ width: 390, height: 800 }); await shot(p, '1-sign-in-phone'); await p.setViewportSize({ width: 1280, height: 800 }); }
  await p.goBack(); check(await p.getByLabel('Type something you would never tell a chatbot').inputValue() === 'typed before signing in', 'the back button returns to the landing page, with what was typed'); await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  let t = Date.now();
  await p.getByRole('button', { name: 'Continue with Google' }).click(); await balance(p, '$0.25');
  check(true, `Google sign-in to a usable balance in ${((Date.now() - t) / 1000).toFixed(1)} s`);
  check(one.c.pages().length === 1, 'the Google window closed itself'); check(!p.url().includes('#'), 'and the sign-in address is gone'); await shot(p, '2-new-chat');
  await ask(p, 'What should a small firm check before using AI on client files?'); await p.locator('.seen').getByText('One payment proof and').waitFor(); await p.locator('.slip').scrollIntoViewIfNeeded(); await shot(p, '3-answer');
  const record = await p.evaluate(() => { const c = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('/chats'))!)!); return c[0].turns[0].receipt.sent; });
  check(/^\d{60,}$/.test(record.nullifier) && record.bytes > 100 && record.readable === true, 'the first answer shows what really reached the gateway, and admits the test model can read it');
  check((await p.locator('.chats li button').first().innerText()).startsWith('What should a small firm'), 'the question became a chat in the sidebar');
  await p.reload(); await p.locator('.chats li button').first().click(); await p.locator('.slip').waitFor(); check(true, 'the chat is still there after a reload');

  await p.getByRole('button', { name: 'Add funds' }).click(); await p.getByText('BNB from your wallet').click(); await p.getByRole('button', { name: 'Continue' }).click(); const to = p.locator('dialog .copy code').first(); await to.waitFor(); await shot(p, '5-send');
  const amount = Number((await p.locator('.send b').first().innerText()).split(' ')[0]);
  t = Date.now(); await rpc('anvil_setBalance', [await to.innerText(), `0x${BigInt(Math.round(amount * 1e18)).toString(16)}`]);
  await p.locator('.steps .past').first().waitFor(); await p.keyboard.press('Escape'); await shot(p, '6-progress');
  await p.waitForFunction(() => Number(document.querySelector('aside .purse b')?.textContent?.slice(1)) > 10); check(true, `BNB arrived, swapped and deposited in ${((Date.now() - t) / 1000).toFixed(1)} s`);

  await p.getByRole('button', { name: /^Team/ }).click(); await p.getByLabel('Name').fill('Research team'); await p.getByLabel('Limit in dollars').fill('4'); await p.getByRole('button', { name: 'Give an Allowance' }).click();
  const link = await p.locator('.made code').innerText(); await shot(p, '7-team');
  await p.getByLabel('Name').fill('Tiny'); await p.getByLabel('Limit in dollars').fill('0'); await p.getByRole('button', { name: 'Give an Allowance' }).click(); await p.getByText('Enter an amount above zero').waitFor();
  await p.getByLabel('Limit in dollars').fill('0.0005'); await p.getByText('$0.0005 is too little to ask with').waitFor(); await p.getByRole('button', { name: 'Give an Allowance' }).click(); await p.getByText('can spend up to $0.0005.').waitFor(); await p.getByText('$0.00 of $0.0005, 0 questions').waitFor(); await shot(p, '7-tiny');
  const tiny = current = await device({ width: 390, height: 800 }); await tiny.p.goto(await p.locator('.made code').innerText()); await tiny.p.getByText('You have $0.0005 to ask with').waitFor(); await tiny.p.getByText('Ask whoever gave you this Allowance for more').waitFor(); await tiny.c.close(); current = one;
  await p.getByRole('button', { name: 'Take back' }).nth(1).click(); await p.getByText('Taken back after').waitFor(); check(true, 'an Allowance can be a fraction of a cent, and be taken back');
  const mate = current = await device({ width: 390, height: 800 }); await mate.p.goto(link); await mate.p.getByText('You have $4.00 to ask with, set aside for Research team').waitFor(); await shot(mate.p, '8-teammate');
  await ask(mate.p, 'hello from the team'); await shot(mate.p, '9-teammate-answer'); check(await dollars(mate.p) === '$4.00' || (await dollars(mate.p)).startsWith('$3.99'), 'the teammate asked with the Allowance'); check(await mate.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('main *')].every((e) => e.getBoundingClientRect().right <= innerWidth + 1) && document.querySelector('.go')!.getBoundingClientRect().right < document.querySelector('.composer')!.getBoundingClientRect().right), 'nothing sticks out on a phone'); await mate.c.close(); current = one;
  await p.reload(); await p.getByRole('button', { name: /^Team/ }).click(); await p.getByText('1 question').waitFor(); await p.getByRole('button', { name: 'Take back' }).click(); await p.waitForFunction(() => document.querySelectorAll('.allowances .link').length === 0); check(true, 'the Purse sees one question and takes the rest back');

  t = Date.now(); await p.getByRole('button', { name: 'Add funds' }).click(); await p.getByText('$25', { exact: true }).click(); const pay = p.getByRole('link', { name: 'Pay $25.00 by card' }); await pay.waitFor(); await shot(p, '4-card');
  await pay.click(); await p.waitForFunction(() => Number(document.querySelector('aside .purse b')?.textContent?.slice(1)) > 35);
  check(true, `card payment to balance in ${((Date.now() - t) / 1000).toFixed(1)} s`);

  await p.locator('aside .purse').click(); await p.getByText('Back it up').waitFor(); await p.getByLabel('Passphrase').fill('four calm bronze eyes'); await p.getByLabel('Repeat it').fill('four calm bronze eyes'); await p.getByRole('button', { name: 'Save with Google' }).click(); await p.getByText('Backed up with your Google account').waitFor(); await shot(p, '10-balance');
  const had = await dollars(p), two = current = await device(); await two.p.goto(`${HOME}/#sign-in`); await two.p.getByRole('button', { name: 'Continue with Google' }).click(); await two.p.getByText('Welcome back').waitFor();
  await two.p.getByLabel('Passphrase').fill('not the right one'); await two.p.getByRole('button', { name: 'Restore' }).click(); await two.p.getByText('does not open this backup').waitFor();
  await two.p.getByLabel('Passphrase').fill('four calm bronze eyes'); await two.p.getByRole('button', { name: 'Restore' }).click(); await balance(two.p, had); check(true, `a second device got ${had} back with Google and the passphrase`); await two.c.close(); current = one;

  // Start without an account, then sign in from the sidebar: the saved balance and what is here now both have to survive.
  const three = current = await device(), q3 = three.p; await q3.goto(HOME); await q3.getByLabel('Type something you would never tell a chatbot').fill('asked before signing in'); await q3.getByRole('button', { name: 'Ask it as nobody' }).click(); await q3.locator('.slip').waitFor();
  check((await q3.locator('.question').innerText()) === 'asked before signing in', 'one click on the first screen asks the question, with free credit'); await shot(q3, '13-not-signed-in');
  const here = await q3.evaluate(() => { const s = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('/purse'))!)!); return s.purses.reduce((t: number, x: any) => t + Number(x.note.bal), 0); });
  await q3.getByRole('button', { name: 'Continue with Google' }).click(); await q3.getByText('Welcome back').waitFor(); await q3.getByLabel('Passphrase').fill('four calm bronze eyes'); await q3.getByRole('button', { name: 'Restore', exact: true }).click();
  await q3.waitForFunction(() => Number(document.querySelector('aside .purse b')?.textContent?.slice(1)) > 1); await q3.locator('.who').getByText('Signed in with Google').waitFor(); const both = Number((await dollars(q3)).slice(1)), want = Number(had.slice(1)) + here / 1e6;
  check(Math.abs(both - want) < 0.011, `signing in later adds the saved balance to the one already here: ${await dollars(q3)}`); check(await q3.locator('.chats li').count() === 1, 'and keeps the chat');
  const menu = async (p: Page) => { await p.locator('.who').click(); await p.locator('#account').getByRole('button', { name: 'Log out' }).click(); };
  await menu(q3); await q3.getByText('only in this browser. Save it').waitFor(); await shot(q3, '14-log-out');
  await q3.getByLabel('Passphrase').fill('five calm bronze eyes'); await q3.getByLabel('Repeat it').fill('five calm bronze eye'); await q3.getByRole('button', { name: 'Save with Google and log out' }).click(); await q3.getByText('are not the same').waitFor();
  const tab = await three.c.newPage(); await tab.goto(HOME); await tab.locator('aside').waitFor();
  await q3.bringToFront(); await q3.getByLabel('Repeat it').fill('five calm bronze eyes'); await q3.getByRole('button', { name: 'Save with Google and log out' }).click();
  await q3.getByText('Ask as nobody.').waitFor(); await tab.getByText('Ask as nobody.').waitFor(); await tab.close(); check(await q3.evaluate(() => localStorage.length) === 0, 'logging out leaves nothing behind, in either tab');
  await q3.getByRole('button', { name: 'Sign in', exact: true }).click(); await q3.getByRole('button', { name: 'Continue with Google' }).click(); await q3.getByText('Welcome back').waitFor(); await q3.getByLabel('Passphrase').fill('five calm bronze eyes'); await q3.getByRole('button', { name: 'Restore', exact: true }).click(); await q3.waitForFunction((w) => Math.abs(Number(document.querySelector('aside .purse b')?.textContent?.slice(1)) - w) < 0.011, both);
  check(true, 'logging back in brings the whole balance back'); await menu(q3); await q3.getByText('Your balance is saved').waitFor(); await q3.locator('dialog[open]').getByRole('button', { name: 'Log out' }).click(); await q3.getByText('Ask as nobody.').waitFor(); await three.c.close(); current = one;

  await p.getByRole('button', { name: 'Privacy' }).click(); await p.getByRole('button', { name: 'Compare', exact: true }).click(); await p.getByText('The same, because this build has no mixnet').waitFor(); await shot(p, '11-privacy'); check(await p.locator('.tour .done').count() === 3, 'the getting-started list ticked off what was done, and not a private deposit that never happened'); await p.locator('aside .purse').click();
  sent = 0; faults.behind = 0; faults.lost = 0; // the server misbehaves right between the parts of the withdrawal
  await p.getByLabel('Send it to').fill('0x00000000000000000000000000000000000000ee'); await p.locator('.exit').getByRole('button', { name: 'Walk away' }).click(); await p.locator('.exits li').nth(1).waitFor(); await p.getByText('can be withdrawn').waitFor({ state: 'detached' });
  check(faults.lost > 0 && faults.behind > 0, `both parts of the withdrawal started, with ${faults.lost} lost answers and ${faults.behind} outdated ones`); await p.locator('.exit').scrollIntoViewIfNeeded(); await shot(p, '12-exit');
  await rpc('evm_increaseTime', [700]); await rpc('evm_mine'); const chainNow = Number((await rpc('eth_getBlockByNumber', ['latest', false])).timestamp);
  await p.evaluate((x) => { const real = Date.now, ahead = x * 1000 - real() + 2000; Date.now = () => real() + ahead; }, chainNow); await p.getByRole('button', { name: 'Collect' }).click(); await p.waitForFunction(() => document.querySelectorAll('.exits a').length === 2);
  check(true, `withdrawn: ${(await p.locator('.exits').innerText()).replace(/\s+/g, ' ')}. Credit left: ${await dollars(p)}`);
  check(broken.length === 0, `no errors in the page${broken.length ? `: ${broken[0]}` : ''}`); log(`Hosts contacted: ${[...hosts].join(', ')}`);
} catch (e) {
  process.exitCode = 1; log(`FAILED: ${(e as Error).message.slice(0, 600)}`); if (current) { await shot(current.p, 'failed'); log((await current.p.locator('body').innerText().catch(() => '')).slice(0, 1500)); } log(broken.join('\n'));
}
await browser.close(); gw.stop(); proxy.close(); shop.close(); anvil.kill(); process.exit();
