// The pool SDK rebuilds its view of the pool from every event since the pool was deployed. Public RPC servers delete events after
// some hours, and asking for them piece by piece gets slower every day. So our test pool's approval service keeps them, and a
// wallet asks the chain only for the last few blocks. Everyone downloads the same list, so asking for it gives nothing away.
import { hexToBigInt, isHex, toHex, type Hex, type Transport } from 'viem';

export interface RawLog { address: Hex; topics: Hex[]; data: Hex; blockNumber: Hex; blockHash: Hex; logIndex: Hex; transactionHash: Hex; transactionIndex: Hex; removed: boolean }
/** Every event of the pool's contracts up to and including block `to`. */
export interface History { to: Hex; logs: RawLog[] }
interface Filter { address?: Hex | Hex[]; topics?: (Hex | Hex[] | null)[]; fromBlock?: Hex | string; toBlock?: Hex | string; blockHash?: Hex }
const n = (h: Hex) => hexToBigInt(h), lower = (x: Hex | Hex[]) => [x].flat().map((v) => v.toLowerCase());

/** The same rules an RPC server uses for eth_getLogs. */
export function matches(l: RawLog, f: Filter, from: bigint, to: bigint): boolean {
  const at = n(l.blockNumber);
  return at >= from && at <= to && (!f.address || lower(f.address).includes(l.address.toLowerCase())) && (f.topics?.length ?? 0) <= l.topics.length && (f.topics ?? []).every((t, i) => t === null || t === undefined || lower(t).includes(l.topics[i]!.toLowerCase()));
}
/** Answers questions about old events from `load`, and passes everything else on. */
export function withHistory(base: Transport, load: () => Promise<History>): Transport {
  return (o) => {
    const t = base(o);
    let kept: Promise<History> | undefined, at = 0;
    const history = (max: number) => { if (!kept || Date.now() - at > max) { at = Date.now(); const k = kept = load(); k.catch(() => { if (kept === k) kept = undefined; }); } return kept; };
    const request = async (q: { method: string; params?: unknown }): Promise<unknown> => {
      const f = (q.params as Filter[] | undefined)?.[0];
      if (q.method !== 'eth_getLogs' || !f || f.blockHash || !isHex(f.fromBlock)) return t.request(q as never);
      const from = n(f.fromBlock), end = isHex(f.toBlock) ? n(f.toBlock) : undefined;
      let h = await history(Infinity).catch(() => undefined);
      if (h && (end === undefined || end > n(h.to))) h = await history(5_000).catch(() => h);
      if (!h || from > n(h.to)) return t.request(q as never);
      const to = n(h.to), old = h.logs.filter((l) => matches(l, f, from, end ?? to));
      if (end !== undefined && end <= to) return old;
      return [...old, ...(await t.request({ method: 'eth_getLogs', params: [{ ...f, fromBlock: toHex(to + 1n) }] } as never) as RawLog[])];
    };
    return { ...t, request: request as typeof t.request };
  };
}
