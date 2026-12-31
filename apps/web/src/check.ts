// Tests anyone can run from the Privacy page. They try things and report what happened, good or bad.
import { askDirectly, type Flow, type Status } from './net.ts';

export interface Seen { direct: string; mixnet: string; /** The other connection, for signing in and paying. */ named: string; /** The mixnet hid nothing. */ same: boolean; /** Both connections came out in the same place. */ joined: boolean }
/** Shows enough of an address to compare two, and not enough to give one away in a screenshot. */
export const mask = (a: string) => (a.includes(':') ? `${a.split(':').slice(0, 2).join(':')}:…` : `${a.split('.').slice(0, 2).join('.')}.•.•`);
const read = async (r: Response) => {
  const { address } = await r.json() as { address: string | null };
  if (!r.ok || !address) throw new Error('The server did not say which address it saw.');
  return address.replace(/^::ffff:/, '');
};
/** Asks our server which address it sees: like a normal website would, the way questions travel, and the way sign-ins and payments do. */
export async function compareAddresses(gateway: string): Promise<Seen> {
  const [mixnet, named] = await Promise.all(['', '?named'].map(async (x) => read(await fetch(`${gateway}/v1/seen${x}`)))) as [string, string], direct = await read(await askDirectly(`${gateway}/v1/seen`));
  return { direct: mask(direct), mixnet: mask(mixnet), named: mask(named), same: direct === mixnet || direct === named, joined: mixnet === named };
}

export interface Attempt { name: string; blocked: boolean }
/** Everything a page can normally use to reach another server without asking `fetch`. The targets are never reached if the app works. */
export async function tryToLeak(): Promise<Attempt[]> {
  const out: Attempt[] = [], note = (name: string, blocked: boolean) => out.push({ name, blocked }), away = 'https://example.com/';
  const attempt = (name: string, f: () => unknown) => { try { f(); note(name, false); } catch { note(name, true); } };
  attempt('XMLHttpRequest', () => new XMLHttpRequest());
  attempt('WebRTC', () => new RTCPeerConnection());
  attempt('EventSource', () => new EventSource(away));
  attempt('WebSocket', () => new WebSocket('wss://example.com/'));
  attempt('WebTransport', () => { if (!('WebTransport' in globalThis)) throw new Error('This browser has none.'); return new (globalThis as unknown as { WebTransport: new (u: string) => unknown }).WebTransport(away); });
  note('sendBeacon', !navigator.sendBeacon(away, 'x'));
  const frame = document.createElement('iframe'); frame.hidden = true; document.body.append(frame);
  try { await frame.contentWindow!.fetch(away, { mode: 'no-cors' }); note('A clean fetch from an iframe', false); } catch { note('A clean fetch from an iframe', true); } finally { frame.remove(); }
  note('An image from another site', await new Promise<boolean>((done) => {
    // A refused image and a missing one look alike, so ask the browser whether its policy stopped it.
    const src = `${away}pixel.png`, stop = (e: SecurityPolicyViolationEvent) => { if (e.blockedURI.startsWith('https://example.com')) end(true); }, end = (v: boolean) => { document.removeEventListener('securitypolicyviolation', stop); clearTimeout(t); done(v); };
    const t = setTimeout(() => end(false), 3000), i = new Image(); document.addEventListener('securitypolicyviolation', stop); i.src = src;
  }));
  return out;
}

export interface Row { what: string; host: string; route: Flow['route'] | 'named'; n: number; failed: number; first: number; typical: number | null }
export function summarise(flows: Flow[]): Row[] {
  return Object.values(Object.groupBy(flows, (f) => `${f.route}|${f.named}|${f.what}|${f.host}`)).map((g) => {
    const [a] = g!, took = g!.filter((f) => f.ms !== undefined).map((f) => f.ms!), later = took.slice(1).sort((x, y) => x - y);
    return { what: a!.what, host: a!.host, route: a!.named && a!.route === 'mixnet' ? 'named' : a!.route, n: g!.length, failed: g!.filter((f) => f.ok === false).length, first: took[0] ?? 0, typical: later.length ? later[later.length >> 1]! : null };
  });
}
export const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 950 ? 2 : 1)} s`;
const WHERE = { mixnet: 'Mixnet, questions', named: 'Mixnet, money and sign-in', direct: 'Direct', files: 'Direct, public files' };
/** What this visit measured, as a file to keep or hand to someone else. */
export function report(o: { network: string; status: Status; rows: Row[]; seen?: Seen; leaks?: Attempt[] }): string {
  return `# Outis routing report

Made in the browser on ${new Date().toISOString().slice(0, 10)}, on ${o.network}. ${o.status.route === 'direct' ? 'This was a development build without the mixnet.' : o.status.took ? `The mixnet took ${seconds(o.status.took)} to connect.` : 'The mixnet was not connected.'}

## Every request this page made

| What | Host | Route | Requests | Failed | First | Typical |
|---|---|---|---|---|---|---|
${o.rows.map((r) => `| ${r.what} | ${r.host} | ${WHERE[r.route]} | ${r.n} | ${r.failed} | ${seconds(r.first)} | ${r.typical === null ? '' : seconds(r.typical)} |`).join('\n')}

The page also talks directly to Nym itself: its directory of nodes, and the entry node, which sees your address and sealed packets.

## The address our server saw

${o.seen ? `| How it was asked | Address |\n|---|---|\n| Directly | ${o.seen.direct} |\n| Like a question | ${o.seen.mixnet} |\n| Like a sign-in or payment | ${o.seen.named} |\n\n${o.seen.same ? 'The mixnet did not hide the address. This is a failure.' : 'The mixnet hid the address.'} ${o.seen.joined ? 'Questions and payments left through the same exit.' : 'Questions and payments left through different exits.'}` : 'Not tested in this visit.'}

## Trying to get around the mixnet

${o.leaks ? o.leaks.map((x) => `- ${x.name}: ${x.blocked ? 'blocked' : 'NOT BLOCKED'}`).join('\n') : 'Not tested in this visit.'}
`;
}
