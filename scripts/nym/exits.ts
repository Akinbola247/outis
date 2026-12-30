// Keeps a list of Nym exits that really carry traffic to this gateway, so that wallets do not have to find out by trying.
// The list only saves time. The exit learns nothing about the person, whoever picked it: their address stops at the entry node.
// Usage: tsx scripts/nym/exits.ts <public gateway URL> <file to write>
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const [gateway, file] = process.argv.slice(2) as [string, string], probe = new URL('probe.ts', import.meta.url).pathname;
const WANT = 24, FAST = 14, PAUSE = 30_000, API = 'https://validator.nymtech.net/api';
/** `node` is the exit's own entry in Nym's directory. */
interface Exit { address: string; node: unknown; seconds: number; at: number }
let good: Exit[] = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Exit[]).filter((x) => x.node) : [], untried: Pick<Exit, 'address' | 'node'>[] = [];
const json = async (path: string) => (await fetch(API + path, { signal: AbortSignal.timeout(40_000) })).json() as Promise<any>;
const measure = (exit: string) => new Promise<number | null>((done) => {
  const p = spawn('nice', ['node', '--import', 'tsx', probe, exit, `${gateway}/v1/info`], { stdio: ['ignore', 'pipe', 'ignore'] });
  let out = ''; p.stdout.on('data', (b) => { out += b; }); p.on('exit', () => { const s = Number(out.match(/took ([\d.]+)/)?.[1]); done(s > 0 ? s : null); });
});
/** Exits the Nym network itself rates as reliable, in random order. */
async function candidates(): Promise<typeof untried> {
  const rated = new Map<number, number>((await json('/v1/unstable/nym-nodes/skimmed/exit-gateways/all?no_legacy=true')).nodes.data.map((n: any) => [n.node_id, Number(n.performance)]));
  const found = new Map<string, unknown>();
  for (let page = 0; ; page++) {
    const r = await json(`/v2/nym-nodes/described?per_page=300&page=${page}`);
    for (const n of r.data) if ((rated.get(n.node_id) ?? 0) >= 0.95 && n.description.declared_role?.exit_ipr && n.description.ip_packet_router) found.set(n.description.ip_packet_router.address, n);
    if (!r.data.length || (page + 1) * 300 >= r.pagination.total) break;
  }
  return [...found].map(([address, node]) => ({ address, node })).sort(() => Math.random() - 0.5);
}
for (let turn = 0; ; turn++) {
  try {
    if (!untried.length) untried = await candidates();
    // Fill the list first. After that, take turns between checking the oldest entry again and trying a new one.
    const again = good.length >= WANT || (good.length > 4 && turn % 2 === 0), exit = again ? good.reduce((a, b) => (a.at < b.at ? a : b)) : untried.pop()!;
    const seconds = await measure(exit.address);
    good = good.filter((x) => x.address !== exit.address);
    if (seconds && seconds < FAST) good.push({ address: exit.address, node: exit.node, seconds, at: Date.now() });
    writeFileSync(`${file}.new`, JSON.stringify(good)); renameSync(`${file}.new`, file);
  } catch (e) { console.error(`[exits] ${(e as Error).message}`); }
  await new Promise((r) => setTimeout(r, good.length < WANT / 2 ? 2_000 : PAUSE));
}
