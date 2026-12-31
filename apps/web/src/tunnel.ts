// Starts Nym's own worker, the one @nymproject/mix-tunnel ships. That package keeps one tunnel per page: it can neither replace one
// that dies, nor try two at once, nor keep questions and sign-ins on different ones. This can.
import type * as Original from '@nymproject/mix-tunnel';
import { wrap } from 'comlink';
import { pickSignal, toMixRequest, toResponse, withSignal } from '@nymproject/mix-fetch/dist/request.js';
import { wasm, worker } from 'virtual:nym-worker';

type Tunnel = typeof Original;
type Handle = Awaited<ReturnType<Tunnel['getMixTunnel']>>;
interface Attempt { handle: Handle; stop(): void }
/** A working tunnel. `fetch` is mix-fetch's own, bound to this tunnel instead of to the only one. */
export interface Tunnelled { fetch: typeof fetch; stop(): void }
let code: Promise<string> | undefined;
/** Exits in use, so that no two tunnels of this page share one. */
const taken = new Set<string>();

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
 * and never a third: on a slow line they take bandwidth from each other, and all of them end up late. It does not start either while the
 * page's other connection is being made. Our server only lists exits that work, so if the first attempt runs out of time, the line is probably slow. The others get twice as long.
 */
const NEXT_AFTER = 15_000, ATTEMPTS = 12, SETUP = 30_000, CARRY = 45_000, PATIENT_FROM = 2;
/** Attempts under way in this page. */
let trying = 0;
/** Connects through whichever exit first brings back `test`. Later exits are chosen from the whole network, in case the list is bad. */
export function race(exits: string[], test: string, atOnce: number, onStep: (step: 'client' | 'route' | 'reply', attempt: number) => void): Promise<Tunnelled> {
  const list = [...exits].sort(() => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32 - 0.5), running = new Map<Attempt, () => void>();
  return new Promise((won, lost) => {
    let started = 0, pending = 0, over = false;
    const launch = async () => {
      const mine = running.size + pending;
      if (over || started >= ATTEMPTS || mine >= atOnce || (mine && trying >= 2)) return;
      started++; trying++;
      let counted = true;
      const free = () => { if (counted) { counted = false; trying--; } };
      const exit = started <= ATTEMPTS - 3 ? list.splice(list.findIndex((x) => !taken.has(x)), 1).find((x) => !taken.has(x)) : undefined, number = started, times = number >= PATIENT_FROM ? 2 : 1, step = (s: 'client' | 'route' | 'reply') => { if (!over) onStep(s, number); };
      let a: Attempt | undefined;
      pending++; step('client'); if (exit) taken.add(exit);
      try {
        try { a = await open(!!exit); } finally { pending--; }
        if (over) throw new Error('Another attempt was faster.');
        running.set(a, free);
        const h = a.handle;
        step('route');
        await inTime(h.setupMixTunnel({ preferredIpr: exit, clientId: `outis-${crypto.randomUUID()}`, connectTimeoutMs: SETUP * times, iprAttemptTimeoutMs: 10_000 * times, dnsTimeoutMs: 8_000 * times }), SETUP * times);
        step('reply');
        const r = await inTime(h.mixFetch(test, { method: 'GET', headers: {} }), CARRY * times) as { status: number };
        if (r.status !== 200) throw new Error('No answer.');
        if (over) throw new Error('Another attempt was faster.');
        over = true; clearInterval(timer); running.delete(a); free();
        for (const [x, freed] of running) { x.stop(); freed(); }
        won({ fetch: through(h), stop: () => { a!.stop(); if (exit) taken.delete(exit); } });
      } catch (e) {
        a?.stop(); if (a) running.delete(a); if (exit) taken.delete(exit); free();
        if (over) return;
        if (started < ATTEMPTS) void launch(); else if (!running.size && !pending) { over = true; clearInterval(timer); lost(e); }
      }
    };
    const timer = setInterval(() => void launch(), NEXT_AFTER);
    void launch();
  });
}
/** What mixFetch() in @nymproject/mix-fetch does, for one given tunnel. */
const through = (h: Handle): typeof fetch => (input, init) => {
  const signal = pickSignal(input, init);
  signal?.throwIfAborted();
  return withSignal(toMixRequest(input, init).then((q) => { signal?.throwIfAborted(); return h.mixFetch(q.url, q.init); }).then(toResponse), signal);
};
