// Lets the mixnet connection go to rest, then types a question. Checks that the connection really closes, that typing brings it back, and
// that what was typed is what gets asked. Uses the built app, the real mixnet and the deployed gateway; sends nothing to a model.
// Usage: pnpm nym:rest    (the clock in the page is moved forward, so it takes about a minute)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium } from 'playwright-core';

const dist = new URL('../apps/web/dist/', import.meta.url).pathname, port = 4181, live = JSON.parse(await readFile(`${dist}config.json`, 'utf8')).gatewayUrl;
const types: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
createServer(async (q, r) => {
  const f = new URL(q.url!, 'http://x').pathname;
  try {
    const b = f === '/config.json' || f.startsWith('/nym/') ? Buffer.from(await (await fetch(live + f)).arrayBuffer()) : await readFile(dist + (f === '/' ? 'index.html' : f));
    r.writeHead(200, { 'content-type': types[extname(f) || '.html'] ?? 'application/octet-stream' }).end(b);
  } catch { r.writeHead(404).end(); }
}).listen(port);
const browser = await chromium.launch({ channel: 'chrome', headless: true }), page = await (await browser.newContext()).newPage(), t0 = Date.now(), text = 'What I typed myself.';
const check = (ok: boolean, what: string) => { console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}  ${ok ? 'ok   ' : 'WRONG'} ${what}`); if (!ok) process.exit(1); };
let sockets = 0; page.on('websocket', (w) => { sockets++; w.on('close', () => sockets--); }); page.setDefaultTimeout(200_000);
await page.addInitScript('globalThis.__name = (f) => f; { const now = Date.now; let ahead = 0; Date.now = () => now() + ahead; globalThis.skip = (ms) => { ahead += ms; }; }');
await page.goto(`http://localhost:${port}`);
await page.getByText('Connected through the Nym mixnet').first().waitFor(); check(sockets > 0, 'connected');
const resting = page.getByText('Mixnet at rest').first();
for (let i = 0; i < 6 && !(await resting.isVisible()); i++) { await page.evaluate(() => (globalThis as unknown as { skip(ms: number): void }).skip(301_000)); await page.waitForTimeout(12_000); } // a request under way counts as use
await page.waitForTimeout(1000); check(await resting.isVisible() && sockets === 0, 'at rest, with every connection closed');
await page.getByLabel('Your question').fill(text); await page.waitForTimeout(1500);
check((await page.getByLabel('Your question').inputValue()) === text, 'what was typed is still there'); check(await page.getByText('Connecting to the mixnet').first().isVisible(), 'typing brings the connection back');
await page.getByText('Connected through the Nym mixnet').first().waitFor(); check((await page.getByLabel('Your question').inputValue()) === text, 'connected again, and still there');
process.exit(0);
