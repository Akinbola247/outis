// One whole run on the deployed app, in real browsers, with nothing swapped out: Nym, Privacy Pools, the vault on BNB Chain and a real model.
// One person asks for $1, another pays it inside Privacy Pools, the first asks a question with it, checks the privacy page and walks away.
// Takes about 25 minutes, 0.005 of the operator's test BNB and a fraction of a cent of answers. Saves every step to deployments/.
// Usage: pnpm live [address] [folder for screenshots]
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const HOME = process.argv[2] ?? 'https://outis-testnet.fly.dev', shots = process.argv[3], t0 = Date.now(), config = await (await fetch(`${HOME}/config.json`)).json();
const steps: { step: string; who?: string; tx?: string; detail?: string; seconds: number }[] = [], hashes = new Set<string>();
const done = (step: string, more: { who?: string; tx?: string; detail?: string } = {}) => { steps.push({ step, ...more, seconds: Math.round((Date.now() - t0) / 1000) }); console.log(`${String(steps.at(-1)!.seconds).padStart(5)}s  ${more.who ? `${more.who}: ` : ''}${step}${more.detail ? `. ${more.detail}` : ''}${more.tx ? `  ${more.tx}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true }), people: Record<string, Page> = {};
const open = async (who: string, url: string) => { const p = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage(); p.setDefaultTimeout(180_000); people[who] = p; await p.goto(url); return p; };
const shot = async (p: Page, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.waitForTimeout(400); await p.screenshot({ path: `${shots}/${name}.png` }); } };
/** The wallet's own record. Everything it did onchain is in there. */
const wallet = (p: Page): Promise<any> => p.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.endsWith('/purse')); return k ? JSON.parse(localStorage.getItem(k)!) : null; });
const look = async () => { for (const [who, p] of Object.entries(people)) for (const t of (await wallet(p))?.funding?.txs ?? []) if (!hashes.has(t.hash)) { hashes.add(t.hash); done(t.label, { who, tx: t.hash }); } };
const until = async <T>(what: string, minutes: number, f: () => Promise<T | false | undefined | null>): Promise<T> => {
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 3000))) {
    await look(); const v = await f(); if (v) return v;
    for (const p of Object.values(people)) { const again = p.getByRole('button', { name: 'Try again' }).first(), look = p.locator('.progress .bad').getByRole('button', { name: 'Look' }); if (await look.isVisible()) await look.click().catch(() => {}); if (await again.isVisible()) { done('Pressed “Try again”', { detail: (await p.locator('dialog[open]').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200) }); await again.click().catch(() => {}); } }
  }
  throw new Error(`Gave up waiting for ${what}.`);
};
const close = async (p: Page) => { if (await p.locator('dialog[open]').isVisible()) await p.keyboard.press('Escape'); };
let code = 1;
try {
  const me = await open('Asker', HOME); await me.getByRole('button', { name: 'Sign in', exact: true }).click(); await me.getByText('Pay with crypto').click();
  await me.getByText('Ask someone else to pay').click(); await me.getByText('$1', { exact: true }).click(); await me.getByRole('button', { name: 'Continue', exact: true }).click();
  const link = await until('the payment link', 8, async () => await me.locator('dialog[open] .copy code').isVisible() && me.locator('dialog[open] .copy code').innerText()); done('Made a payment link for $1', { who: 'Asker' }); await shot(me, '1-link');
  const them = await open('Payer', link); await them.getByRole('button', { name: 'Pay with our test BNB' }).click();
  await until('the payment', 15, () => them.getByText('Paid $1.00 for somebody').isVisible()); done('Paid inside the pool', { who: 'Payer', detail: 'BNB Chain shows no payer, recipient or amount' }); await shot(them, '2-paid'); await them.context().close(); delete people.Payer;
  await until('the balance', 20, async () => (await me.locator('aside .purse b').textContent())!.startsWith('$1.00')); done('The balance arrived, in a browser that never held BNB', { who: 'Asker' }); await close(me);
  await me.getByLabel('Your question').fill('In two sentences: how can a reporter check leaked billing records without exposing the source?'); await me.keyboard.press('Enter');
  await until('the answer', 6, () => me.locator('article').last().locator('.slip').isVisible()); await me.locator('.slip > summary').last().click(); const slip = (await me.locator('.slip').last().innerText()).replace(/\s+/g, ' ');
  done('Asked a question and checked the answer', { who: 'Asker', detail: `${slip.slice(0, 160)}` }); await shot(me, '3-answer');
  if (/test model/i.test(slip)) throw new Error('That was the test model, not a real one.');
  await me.getByRole('button', { name: 'Privacy', exact: true }).click(); await me.getByRole('button', { name: 'Compare', exact: true }).click(); await until('the address check', 5, () => me.locator('.versus').isVisible());
  const seen = await me.locator('.versus dd').allInnerTexts(); await me.getByRole('button', { name: 'Try to leak' }).click(); await me.locator('.leaks').waitFor(); const leaks = await me.locator('.leaks li b').allInnerTexts();
  done('Compared the addresses our server sees', { who: 'Asker', detail: `directly ${seen[0]!.split(/[.:]/)[0]}…, asking ${seen[1]}, paying ${seen[2]}; ${leaks.filter((x) => x === 'Blocked').length} of ${leaks.length} ways around the mixnet blocked` }); await shot(me, '4-privacy');
  if (new Set(seen).size < seen.length) console.log('Two of the addresses look the same in the part that is shown.');
  await me.locator('aside .purse b').click(); await me.getByLabel('Send it to').fill(privateKeyToAccount(generatePrivateKey()).address); await me.getByRole('button', { name: 'Walk away', exact: true }).click();
  const exit = await until('the withdrawal to start', 8, async () => (await wallet(me)).exits.at(-1)); done('Started walking away with the rest', { who: 'Asker', tx: exit.startTx, detail: `$${Number(exit.balance) / 1e6}` });
  const paid = await until('the exit window', config.window / 60 + 12, async () => { const b = me.getByRole('button', { name: 'Collect' }); if (await b.isVisible() && await b.isEnabled()) await b.click().catch(() => {}); return (await wallet(me)).exits.at(-1).doneTx as string | undefined; }); done('The contract paid out what was left', { who: 'Asker', tx: paid }); await shot(me, '5-paid-out');
  writeFileSync(new URL(`../deployments/${config.network}.live.json`, import.meta.url), JSON.stringify({ at: new Date().toISOString(), site: HOME, network: config.network, vault: config.vault, pool: config.pool?.pool, steps }, null, 2) + '\n');
  console.log(`\nAll ${steps.length} steps passed. Saved to deployments/${config.network}.live.json`); code = 0;
} catch (e) { console.error(e); for (const [who, p] of Object.entries(people)) { if (shots) await p.context().storageState({ path: `${shots}/wallet-${who}.json` }).catch(() => {}); /* the money is still in there */ await shot(p, `failed-${who}`).catch(() => {}); console.log(who, (await p.locator('body').innerText().catch(() => '')).slice(0, 800)); } }
await browser.close(); process.exit(code);
