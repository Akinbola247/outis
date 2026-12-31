// Measures the built web app in a real browser and writes docs/ROUTING.md: every outgoing flow, the address servers see,
// attempts to get around the mixnet, and latency. Needs Google Chrome and `pnpm --filter @outis/web build`.
// Usage: pnpm nym:report
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium } from 'playwright-core';
import { mask } from '../apps/web/src/format.ts';
import { networks } from './lib/networks.ts';

const dist = new URL('../apps/web/dist/', import.meta.url).pathname, port = 4179, home = `http://localhost:${port}`;
const types: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const config = JSON.parse(await readFile(`${dist}config.json`, 'utf8')), publicGateway = config.gatewayUrl.startsWith('https://');
if (config.network === 'local') config.rpcUrl = networks['bsc-testnet']!.rpcUrl; // the mixnet cannot reach this machine
createServer(async (q, r) => {
  const f = new URL(q.url!, home).pathname;
  if (f === '/config.json') return void r.writeHead(200, { 'content-type': types['.json'] }).end(JSON.stringify(config));
  try { const b = await readFile(dist + (f === '/' ? 'index.html' : f)); r.writeHead(200, { 'content-type': types[extname(f) || '.html'] ?? 'application/octet-stream' }).end(b); } catch { r.writeHead(404).end(); }
}).listen(port);

const rpc = (method: string) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }) });
const flows: { name: string; url: string; init?: object }[] = [
  { name: 'BNB Chain', url: config.rpcUrl, init: rpc('eth_blockNumber') },
  { name: 'Hardware proof (Intel)', url: 'https://api.trustedservices.intel.com/tdx/certification/v4/qe/identity' },
  { name: 'Privacy Pools approval', url: 'https://api-v2.0xbow.io/association-set/root?chainId=56' }, // 0xbow's public service, also when the app uses our test pool
  ...(publicGateway ? [{ name: 'Outis gateway', url: `${config.gatewayUrl}/v1/info` }] : []),
];
const browser = await chromium.launch({ channel: 'chrome', headless: true }), page = await (await browser.newContext()).newPage();
const directHttp = new Map<string, number>(), sockets = new Set<string>();
page.on('request', (r) => { const u = new URL(r.url()); if (u.protocol.startsWith('http') && u.origin !== home) directHttp.set(u.host, (directHttp.get(u.host) ?? 0) + 1); });
page.on('websocket', (w) => sockets.add(new URL(w.url()).host));
await page.addInitScript('globalThis.__name = (f) => f'); // tsx adds calls to this helper
const t0 = Date.now();
await page.goto(home);
await page.getByText('Connected through the Nym mixnet').first().waitFor({ timeout: 180_000 });
const connected = Date.now() - t0;
console.log(`Mixnet up in ${connected} ms`);
const viaApp = (url: string, init?: object) => page.evaluate(async ([u, i]) => {
  const s = performance.now();
  try { const r = await fetch(u as string, i as RequestInit); return { status: r.status, body: await r.text(), ms: Math.round(performance.now() - s) }; } catch (e) { return { status: 0, body: String(e), ms: Math.round(performance.now() - s) }; }
}, [url, init] as const);
const direct = async (url: string, init?: object) => { const s = performance.now(); const r = await fetch(url, init); await r.text(); return { status: r.status, ms: Math.round(performance.now() - s) }; };

// An echo service answers what it sees. Our own server does the same, and only there does the app use its second connection.
const ECHO = 'https://api.ipify.org', t1 = Date.now(), told = (r: { status: number; body: string }) => { if (r.status !== 200) throw new Error(`The address check failed: ${r.body}`); return r.body.trim(); };
const [mine, echoed, asked, signed] = await Promise.all([fetch(ECHO).then((r) => r.text()), viaApp(ECHO).then(told), ...(publicGateway ? ['', '?named'].map(async (x) => JSON.parse(told(await viaApp(`${config.gatewayUrl}/v1/seen${x}`))).address.replace(/^::ffff:/, '') as string) : [])]) as [string, string, string?, string?];
const second = Date.now() - t1, hidden = [echoed, asked, signed].every((x) => x !== mine.trim()), apart = !publicGateway || asked !== signed;
const addresses = [['The echo service, asked directly', mine], ['The echo service, asked through the app', echoed], ['Our server, on the connection for questions', asked], ['Our server, on the connection for sign-in and money', signed]].filter((x): x is [string, string] => !!x[1]).map(([k, v], i) => [k, i ? mask(v.trim()) : `${v.split(/[.:]/)[0]}.•.•.•`]); // even less of the first, which is somebody's home
console.log(addresses, { hidden, apart, second });

const bypass = await page.evaluate(async () => {
  const o: Record<string, string> = {}, attempt = (name: string, f: () => unknown) => { try { f(); o[name] = 'NOT BLOCKED'; } catch { o[name] = 'Blocked'; } };
  attempt('XMLHttpRequest', () => new XMLHttpRequest()); attempt('WebRTC', () => new RTCPeerConnection()); attempt('EventSource', () => new EventSource('https://example.com/'));
  attempt('WebSocket', () => new WebSocket('wss://example.com/')); attempt('WebTransport', () => new (globalThis as unknown as { WebTransport: new (u: string) => unknown }).WebTransport('https://example.com/'));
  o.sendBeacon = navigator.sendBeacon('https://example.com/', 'x') ? 'NOT BLOCKED' : 'Blocked';
  const f = document.createElement('iframe'); document.body.append(f);
  try { await f.contentWindow!.fetch('https://example.com/'); o['A clean fetch from an iframe'] = 'NOT BLOCKED'; } catch { o['A clean fetch from an iframe'] = 'Blocked'; }
  o['An external image'] = await new Promise((r) => { const i = new Image(); i.onload = () => r('NOT BLOCKED'); i.onerror = () => r('Blocked'); i.src = 'https://www.google.com/favicon.ico'; });
  return o;
});
console.log(bypass);
/** The one gap the policy has to leave, tried the way hostile code would: with a clean copy of WebSocket from an empty frame. */
const socket = await page.evaluate((u) => new Promise<boolean>((r) => {
  const f = document.createElement('iframe'); document.body.append(f); setTimeout(() => r(false), 8000);
  try { const s = new (f.contentWindow as unknown as typeof globalThis).WebSocket(u); s.onopen = () => { s.close(); r(true); }; s.onerror = () => r(false); } catch { r(false); }
}), 'wss://bsc-testnet-rpc.publicnode.com');
console.log(`A socket from an empty frame opens: ${socket}`);

const RUNS = 5, rows: { name: string; host: string; first: number; median: number; direct: number }[] = [];
for (const f of flows) {
  const nym: number[] = [], clear: number[] = [];
  for (let i = 0; i < RUNS; i++) { const r = await viaApp(f.url, f.init); if (r.status === 0) throw new Error(`${f.name} failed: ${r.body}`); nym.push(r.ms); clear.push((await direct(f.url, f.init)).ms); }
  const later = nym.slice(1).sort((a, b) => a - b), c = clear.slice(1).sort((a, b) => a - b), mid = (x: number[]) => Math.round((x[(x.length - 1) >> 1]! + x[x.length >> 1]!) / 2);
  rows.push({ name: f.name, host: new URL(f.url).host, first: nym[0]!, median: mid(later), direct: mid(c) });
  console.log(rows.at(-1));
}
await browser.close();
const others = [...directHttp].filter(([h]) => h !== 'validator.nymtech.net'), ok = hidden && apart && !others.length && Object.values(bypass).every((v) => v === 'Blocked');

await writeFile(new URL('../docs/ROUTING.md', import.meta.url), `# Where the wallet's traffic goes

Measured on ${new Date().toISOString().slice(0, 10)} by \`pnpm nym:report\`, using the production build in Chrome. Run it again to check these numbers yourself.

## Every outgoing flow

| Flow | Host | Route | Why |
|---|---|---|---|
| Questions with their payment proofs, Allowances, free credit without a sign-in | the Outis gateway | Mixnet, **connection 1** | This is what you ask. |
| Signing in, backups, claiming a deposit, card and ZEC orders | the Outis gateway | Mixnet, **connection 2** | This is what could name you. |
| Reading BNB Chain and sending transactions | \`${new URL(config.rpcUrl).host}\` | Mixnet, connection 2 | An RPC server would otherwise tie your address to your wallet. |
| Privacy Pools approval and relayer | ${config.pool?.official ? 'the pool operator' : 'the Outis gateway (test pool)'} | Mixnet, connection 2 | It would otherwise tie the deposit to the withdrawal. |
| Hardware certificates | \`api.trustedservices.intel.com\`, \`certificates.trustedservices.intel.com\`, NVIDIA's attestation service | Mixnet, connection 1 | Asking for them shows that you use private AI. |
| The app itself: page, scripts, fonts, circuit files | the web host | **Direct** | A page cannot load itself through a mixnet it has not started yet. The files are public and the same for everyone. The host learns that an address opened Outis, not what it did there. |
| Signing in with Google, paying on Stripe's page | \`accounts.google.com\`, \`checkout.stripe.com\` | **Direct** | Optional. Each opens in its own window, like any website, and only if you choose it. None of their code runs inside the app. |
| Paying from a browser wallet | the wallet extension's own servers | **Direct** | Optional. An extension keeps its own connection, which no page can change. |
| The address check on the Privacy page | the Outis gateway, \`/v1/seen\` | Both mixnet connections, and once **Direct** | Only when you press Compare. It shows the address we would see without the mixnet, so one request has to go without it. |
| Nym's directory | \`validator.nymtech.net\` | **Direct** | The client needs the list of mix nodes before it can connect. Every Nym user makes the same request. |
| Exits that work | the web host, \`/nym/exits.json\` | **Direct** | Our server keeps testing exits, so nobody waits for a dead one. It is a public file, the same for everyone. Entry and mix nodes still come from Nym's directory, and your address stops at the entry. |
| Nym entry gateway | one public Nym node, over \`wss:\` | **Direct** | This is the way into the mixnet. It sees your address and encrypted packets, never the destination. |

## Two connections, two exits

A server cannot see your address, but it can see which exit a request came from. If your sign-in and your questions left through the same exit in the same minute, that server could guess they belong together. So the wallet opens a second mixnet connection for anything that could name you, with its own client identity and an exit the first one does not use. It opens only when it is needed. Each connection reconnects through a new exit if its own stops answering.

Questions asked in one visit still share an exit, so they can look related to each other. They can't be tied to a name.

The gateway makes its own direct calls to BNB Chain, NEAR AI, a Zcash server and price feeds. They carry no user address, because the gateway never receives one.

## The address a server sees

An echo service (\`api.ipify.org\`) and our own server were asked which address they saw. Most of the first row is hidden because it is a home address, and half of the others.

| Asked | Address seen |
|---|---|
${addresses.map(([k, v]) => `| ${k} | \`${v}\` |`).join('\n')}

${hidden ? '**No server saw the real address.**' : '**A server saw the real address. This is a failure.**'} ${publicGateway ? apart ? 'Questions and sign-ins left through different exits.' : '**Questions and sign-ins left through the same exit. This is a failure.**' : ''}

## Trying to get around the mixnet

The app replaces \`fetch\` and removes the other ways out. The page's Content Security Policy then blocks the same things again in the browser itself, so a library that finds another way still gets nowhere. If the mixnet is down, requests fail. They never fall back to a direct connection.

| Attempt from inside the page | Result |
|---|---|
${Object.entries(bypass).map(([k, v]) => `| ${k} | ${v} |`).join('\n')}

Direct HTTP hosts Chrome saw during the whole run, apart from the app's own: ${[...directHttp.keys()].map((h) => `\`${h}\``).join(', ')}.

**One gap is left, on purpose.** The policy has to allow \`wss:\` to any host, because that is how the Nym client reaches its entry node. The app removes \`WebSocket\` from the page, but code that takes a clean copy from an empty frame ${socket ? 'can still open one. We tried, and it worked' : 'might still open one, although our attempt failed'}. We could close this by allowing only entry nodes we picked, but we already suggest the exits, and nobody should pick both ends of your route. So the defence is that no hostile code gets in: the app loads no scripts from other companies, and the policy refuses any that are added.

## Latency

The mixnet took ${(connected / 1000).toFixed(1)} s to connect, once per visit. ${publicGateway ? `The second connection took ${(second / 1000).toFixed(1)} s, in the background. ` : ''}Each request was then made ${RUNS} times. The first one to a host is slower because it looks up the name and opens a connection through the mixnet. The Outis gateway is already warm, because the app uses it to test the tunnel while connecting.

| Flow | First request | Later requests (median) | Direct (median) |
|---|---|---|---|
${rows.map((r) => `| ${r.name} (\`${r.host}\`) | ${(r.first / 1000).toFixed(1)} s | ${(r.median / 1000).toFixed(1)} s | ${(r.direct / 1000).toFixed(2)} s |`).join('\n')}
${publicGateway ? '' : '\nThe Outis gateway is missing from this table because it was running on the same machine, which a mixnet exit cannot reach.\n'}`);
console.log(ok ? 'Passed. Wrote docs/ROUTING.md' : `FAILED: ${JSON.stringify({ hidden, others, bypass })}`);
process.exit(ok ? 0 : 1);
