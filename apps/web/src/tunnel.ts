// Stands in for @nymproject/mix-tunnel (see vite.config.ts). The original keeps one tunnel per page: it can neither replace one
// that dies nor try two at once. This starts the same worker for every attempt, and keeps the first that works.
import type * as Original from '@nymproject/mix-tunnel';
import { wrap } from 'comlink';
import { wasm, worker } from 'virtual:nym-worker';

type Tunnel = typeof Original;
type Handle = Awaited<ReturnType<Tunnel['getMixTunnel']>>;
interface Attempt { handle: Handle; stop(): void }
let current: Attempt | undefined, code: Promise<string> | undefined;

/**
 * Before connecting to an exit, the client looks it up in a list of every node there is, which is 0.8 MB. For the exits our server
 * tested, it answers with the same entries for just those. Everything about the route itself still comes from Nym's own servers.
 */
const SHORT_LIST = `const all = self.fetch.bind(self); self.fetch = (i, o) => new URL(i.url ?? i).pathname.endsWith('/nym-nodes/described') ? all('${location.origin}/nym/exits.json') : all(i, o);`;
async function open(listed: boolean): Promise<Attempt> {
  const text = await (code ??= fetchFile(worker)), wasmUrl = JSON.stringify(new URL(wasm, location.href).href);
  // Made from text, so that the page's security policy applies inside the worker as well.
  const url = URL.createObjectURL(new Blob([`self.NYM_WASM = ${wasmUrl}; ${listed ? SHORT_LIST : ''}\n${text}`], { type: 'text/javascript' })), w = new Worker(url), stop = () => w.terminate();
  try {
    await inTime(new Promise<void>((yes, no) => { w.onerror = () => no(new Error('The Nym client did not start.')); w.addEventListener('message', (m) => { if (m.data?.kind === 'Loaded') yes(); }); }), 120_000);
  } catch (e) { stop(); throw e; } finally { URL.revokeObjectURL(url); }
  return { handle: wrap(w) as unknown as Handle, stop };
}
const fetchFile = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error('The Nym client could not be loaded.'); return r.text(); };
const inTime = <T>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('Too slow.')), ms))]);

/**
 * Exits are run by volunteers, and many answer but carry nothing. So a second attempt starts when the first is slow. Not sooner,
 * and never a third: on a slow line they take bandwidth from each other, and all of them end up late.
 */
const NEXT_AFTER = 15_000, AT_ONCE = 2, ATTEMPTS = 12, SETUP = 30_000, CARRY = 45_000;
/** Connects through whichever exit first brings back `test`. Later exits are chosen from the whole network, in case the list is bad. */
export function race(exits: string[], test: string, onStep: (step: 'client' | 'route' | 'reply', attempt: number) => void = () => {}): Promise<void> {
  current?.stop(); current = undefined;
  const list = [...exits].sort(() => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32 - 0.5), running = new Set<Attempt>();
  return new Promise((won, lost) => {
    let started = 0, pending = 0, over = false;
    const launch = async () => {
      if (over || started >= ATTEMPTS || running.size + pending >= AT_ONCE) return;
      const exit = started++ < ATTEMPTS - 3 ? list.pop() : undefined, number = started, step = (s: 'client' | 'route' | 'reply') => { if (!over) onStep(s, number); };
      let a: Attempt | undefined;
      pending++; step('client');
      try {
        try { a = await open(!!exit); } finally { pending--; }
        if (over) throw new Error('Another attempt was faster.');
        running.add(a);
        const h = a.handle;
        step('route');
        await inTime(h.setupMixTunnel({ preferredIpr: exit, clientId: `outis-${crypto.randomUUID()}`, connectTimeoutMs: SETUP, iprAttemptTimeoutMs: 10_000, dnsTimeoutMs: 8_000 }), SETUP);
        step('reply');
        const r = await inTime(h.mixFetch(test, { method: 'GET', headers: {} }), CARRY) as { status: number };
        if (r.status !== 200) throw new Error('No answer.');
        if (over) throw new Error('Another attempt was faster.');
        over = true; clearInterval(timer); current = a; running.delete(a);
        for (const x of running) x.stop();
        won();
      } catch (e) {
        a?.stop(); if (a) running.delete(a);
        if (over) return;
        if (started < ATTEMPTS) void launch(); else if (!running.size && !pending) { over = true; clearInterval(timer); lost(e); }
      }
    };
    const timer = setInterval(() => void launch(), NEXT_AFTER);
    void launch();
  });
}
export const getMixTunnel: Tunnel['getMixTunnel'] = async () => { if (!current) throw new Error('The mixnet is not connected.'); return current.handle; };
export const setupMixTunnel: Tunnel['setupMixTunnel'] = async () => { throw new Error('Use race() to connect.'); };
export const getTunnelState: Tunnel['getTunnelState'] = async () => (await getMixTunnel()).getTunnelState();
export const disconnectMixTunnel: Tunnel['disconnectMixTunnel'] = async () => { current?.stop(); current = undefined; };
