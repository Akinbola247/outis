// The only way out of this page. Everything goes through the Nym mixnet except our own public files,
// which are the same for every visitor. Every request is recorded so the user can see where it went.
export type Route = 'mixnet' | 'direct' | 'files';
export interface Flow { id: number; at: number; route: Route; what: string; host: string; ms?: number; bytes?: number; ok?: boolean }
/** `step` is how far the newest attempt to connect has come, and `attempt` which one that is. */
export type Step = 'client' | 'route' | 'reply';
export type Status = { state: 'connecting' | 'ready' | 'failed'; route: Route; detail?: string; step?: Step; attempt?: number; /** How long connecting took. */ took?: number };

const FILES = /^\/(assets|circuits|pool-circuits)\/|^\/(config\.json|favicon\.svg)?$/;
const flows: Flow[] = [], listeners = new Set<() => void>();
let status: Status = { state: 'connecting', route: 'mixnet' }, next = 1, labels: [string, string][] = [];
let snapshot = { flows: [] as Flow[], status };
const changed = () => { snapshot = { flows: [...flows], status }; listeners.forEach((l) => l()); };
export const network = { subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; }, get: () => snapshot };
const setStatus = (s: Status) => { status = s; changed(); };
/** Names requests by URL prefix, longest first. */
export function nameFlows(l: [string, string][]) { labels = [...l].sort((a, b) => b[0].length - a[0].length); }

const native = globalThis.fetch.bind(globalThis);
let outside: Promise<typeof fetch> | undefined;
export const direct = import.meta.env.VITE_DIRECT === '1';

const inTime = <T>(p: Promise<T>, ms: number, why: string): Promise<T> => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error(why)), ms))]);

/** `line` counts connections, so that what is still timing out on a dead one is not held against its replacement. */
let failures = 0, line = 0, exits: string[] = [], first = '';
/** `test` is the first request of every connection. It should go to our gateway, because the first request to a host is the slow one. */
export function connectWith(o: { exits: string[]; test: string }) { ({ exits, test: first } = o); }

/** Connects once per page. This usually takes 15 to 40 seconds. */
export function connect(): Promise<typeof fetch> {
  return (outside ??= (async () => {
    if (direct) { setStatus({ state: 'ready', route: 'direct' }); return native; }
    setStatus({ state: 'connecting', route: 'mixnet', step: 'client', attempt: 1 });
    const start = Date.now();
    try {
      const [{ mixFetch }, { race }] = await Promise.all([import('@nymproject/mix-fetch'), import('./tunnel.ts')]);
      await race(exits, first, (step, attempt) => { if (attempt >= (status.attempt ?? 1)) setStatus({ state: 'connecting', route: 'mixnet', step, attempt }); });
      failures = 0; line++;
      setStatus({ state: 'ready', route: 'mixnet', took: Date.now() - start });
      return mixFetch as unknown as typeof fetch;
    } catch (e) {
      outside = undefined;
      setStatus({ state: 'failed', route: 'mixnet', detail: e instanceof Error ? e.message : String(e) });
      throw new Error('Could not connect to the mixnet. Nothing was sent.');
    }
  })());
}
/** An exit can also die later. After three lost requests in a row, the next request goes through a new one. */
function lost(on: number) {
  if (direct || on !== line || status.state !== 'ready' || ++failures < 3) return;
  failures = 0;
  setStatus({ state: 'connecting', route: 'mixnet' });
  outside = undefined; // race() stops the dead tunnel
  connect().catch(() => {});
}

export const routed: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  if (url.protocol === 'data:' || url.protocol === 'blob:') return native(input, init);
  const file = url.origin === location.origin && method === 'GET' && FILES.test(url.pathname);
  const flow: Flow = { id: next++, at: Date.now(), route: file ? 'files' : direct ? 'direct' : 'mixnet', host: url.host,
    what: file ? 'Public app files' : (labels.find(([p]) => url.href.startsWith(p))?.[1] ?? 'Other') };
  flows.push(flow); if (flows.length > 300) flows.shift();
  changed();
  const start = performance.now();
  try {
    // Mixnet requests get lost now and then. Reading twice is harmless; anything else is retried by its own caller, if at all.
    const outisGateway = flow.what === 'Outis gateway', chainRead = flow.what === 'BNB Chain' && typeof init?.body === 'string' && !init.body.includes('eth_sendRawTransaction');
    const patience = ['Question', 'Privacy Pools relayer'].includes(flow.what) ? 120_000 : flow.what === 'Hardware proof (gateway)' ? 60_000 : chainRead ? 30_000 : method === 'GET' || flow.what === 'Free credit' ? 15_000 : 45_000, tries = file || outisGateway ? 1 : method === 'GET' ? 3 : chainRead ? 2 : 1; // the gateway client has its own retries
    let r: Response;
    for (let i = 1; ; i++) {
      const send = file ? native : await connect(), on = line;
      try { r = await inTime(send(input as RequestInfo, init), file ? 300_000 : patience, 'No answer came back through the mixnet.'); if (!file && on === line) failures = 0; break; } catch (e) { if (!file) lost(on); if (i >= tries) throw e; }
    }
    flow.ok = r.status < 500 || r.status === 501; // the pool's service says 501 for lists that the SDK then reads from the chain
    flow.bytes = Number(r.headers.get('content-length') ?? 0) || undefined;
    return r;
  } catch (e) { flow.ok = false; throw e; } finally { flow.ms = Math.round(performance.now() - start); changed(); }
};

/** The one request that skips the mixnet on purpose. Only for the address check on the Privacy page, when someone asks for it. */
export async function askDirectly(url: string): Promise<Response> {
  const flow: Flow = { id: next++, at: Date.now(), route: 'direct', host: new URL(url).host, what: 'Address check, direct on purpose' }, start = performance.now();
  flows.push(flow); changed();
  try { const r = await inTime(native(url, { cache: 'no-store' }), 15_000, 'No answer.'); flow.ok = r.ok; return r; } catch (e) { flow.ok = false; throw e; } finally { flow.ms = Math.round(performance.now() - start); changed(); }
}

/** Shuts every other door, so a library cannot go around the mixnet by accident. The page's CSP does the same again. */
export function install(f: typeof fetch) {
  globalThis.fetch = f;
  const closed = (name: string) => class { constructor() { throw new Error(`${name} is disabled: it would bypass the mixnet.`); } };
  if (!direct) {
    // The Nym client opens its own sockets inside its worker, which these page-level changes do not touch.
    Object.assign(globalThis, { XMLHttpRequest: closed('XMLHttpRequest'), EventSource: closed('EventSource'), RTCPeerConnection: closed('WebRTC') });
    navigator.sendBeacon = () => false;
  }
}
