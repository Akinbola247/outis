// Approval service (ASP) for our TEST pool. It approves every deposit. Mainnet uses 0xbow's real one.
// Deposits register an encrypted label onchain. This decrypts each label, adds it to the approved set and
// publishes the set's Merkle root. It also keeps every event of the pool's contracts in a file and hands them to wallets,
// because public RPC servers delete them after some hours. Without the file, it reads them again from `old`.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { CryptoService, MerkleService, PoseidonHashService } from '@0xbow/privacy-pools-v2-sdk';
import { x25519 } from '@noble/curves/ed25519';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { History, RawLog } from '@outis/pool';
import { decodeEventLog, hexToBytes, bytesToHex, parseAbi, toHex, type Account, type Address, type Chain, type Hex, type PublicClient, type Transport, type WalletClient } from 'viem';

const abi = parseAbi(['event LabelRegistered(bytes _ciphertext)', 'event ASPRootUpdated(uint256 indexed _root, bytes _ipfsCID)', 'function updateASPRoot(uint256 _root, bytes _ipfsCID)']);
interface Label { label: bigint; leaf: Hex }
export interface ApprovalSettings {
  pub: PublicClient; wallet: WalletClient<Transport, Chain, Account>; registry: Address; /** The pool's other contracts. */ contracts: Address[]; fromBlock: bigint; /** An RPC server that still has old events. */ old?: PublicClient; /** Where events are kept between restarts. */ file?: string; viewingKey: Hex; port: number; host?: string; scanMs: number; range?: bigint; log: (m: string) => void;
}
export async function startApprovals(s: ApprovalSettings) {
  const crypto = new CryptoService(), hash = await PoseidonHashService.create(), merkle = new MerkleService({ hashService: hash });
  const h = (...v: string[]) => hash.hash(v as never) as Hex, range = s.range ?? 1000n;
  const labels: Label[] = [];
  const all = [s.registry, ...s.contracts], seen = new Set<string>(), name = (l: RawLog) => `${l.blockHash}:${l.logIndex}`;
  let logs: RawLog[] = [], cursor = s.fromBlock, published = 0n, approved = 0, busy = false, written = 0;
  /** Blocks this close to the newest are read again, because a public RPC server can be behind and leave events out. */
  const SETTLE = 40n;

  const read = (ciphertext: Hex): Label | undefined => {
    try { // layout: 32-byte sender key, then the encrypted deposit details
      const shared = crypto.ecdh(s.viewingKey as never, ciphertext.slice(0, 66) as never);
      const d = JSON.parse(new TextDecoder().decode(crypto.decrypt(`0x${ciphertext.slice(66)}` as never, shared as never) as Uint8Array));
      const label = h(h(d.noteAddressHash, d.tokenId, d.value, d.metadata), d.depositSecret);
      return { label: BigInt(label), leaf: h(label) };
    } catch { s.log('Skipped a deposit label that was not encrypted to this service.'); return undefined; }
  };
  const rootOf = async (n: number) => (n === 0 ? 0n : BigInt(await merkle.computeRoot(labels.slice(0, n).map((l) => l.leaf) as never) as string));
  const take = (l: RawLog) => {
    if (seen.has(name(l))) return;
    seen.add(name(l)); logs.push(l);
    if (l.address.toLowerCase() !== s.registry.toLowerCase()) return;
    let e; try { e = decodeEventLog({ abi, topics: l.topics as never, data: l.data }); } catch { return; } // another event of the registry
    if (e.eventName === 'ASPRootUpdated') published = e.args._root;
    else { const found = read(e.args._ciphertext); if (found) labels.push(found); }
  };
  const save = () => { written = Date.now(); if (!s.file) return; writeFileSync(`${s.file}.new`, JSON.stringify({ contracts: all, cursor: String(cursor), logs })); renameSync(`${s.file}.new`, s.file); };
  if (s.file && existsSync(s.file)) {
    const kept = JSON.parse(readFileSync(s.file, 'utf8')) as { contracts: Address[]; cursor: string; logs: RawLog[] };
    if (String(kept.contracts) === String(all)) { kept.logs.forEach(take); cursor = BigInt(kept.cursor); }
  }
  const ask = async (fromBlock: bigint, toBlock: bigint) => {
    const q = { method: 'eth_getLogs' as const, params: [{ address: all, fromBlock: toHex(fromBlock), toBlock: toHex(toBlock) }] as const };
    try { return await s.pub.request(q as never) as RawLog[]; } catch (e) { if (!s.old) throw e; return await s.old.request(q as never) as RawLog[]; }
  };
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const head = await s.pub.getBlockNumber({ cacheTime: 0 });
      const before = logs.length;
      for (let from = cursor; from <= head; from += range) {
        const to = from + range - 1n < head ? from + range - 1n : head;
        (await ask(from, to)).forEach(take);
        const settled = to < head - SETTLE ? to : head - SETTLE;
        if (settled >= cursor) cursor = settled + 1n;
      }
      if (logs.length > before || Date.now() - written > 300_000) save();
      if (approved === labels.length) return;
      const count = labels.length, root = await rootOf(count);
      if (root !== published) {
        const { request } = await s.pub.simulateContract({ address: s.registry, abi, functionName: 'updateASPRoot', args: [root, bytesToHex(new TextEncoder().encode('outis-testnet'.padEnd(46, '0')))], account: s.wallet.account });
        const r = await s.pub.waitForTransactionReceipt({ hash: await s.wallet.writeContract(request) });
        if (r.status !== 'success') throw new Error(`Publishing the approval root reverted: ${r.transactionHash}`);
        published = root;
        s.log(`Approved ${count - approved} deposit(s): ${r.transactionHash}`);
      }
      approved = count;
    } finally { busy = false; }
  }
  const run = () => tick().catch((e) => s.log(`Approval check failed: ${e.shortMessage ?? e.message}`));

  const app = new Hono();
  app.use('*', cors());
  app.get('/health', (c) => c.json({ status: 'ok', approved }));
  app.get('/association-set/root', (c) => c.json({ root: approved === 0 ? '0' : published.toString() }));
  app.get('/association-set/leaves', (c) => c.json({ leaves: labels.slice(0, approved).map((l) => BigInt(l.leaf).toString()) }));
  // Only what is settled, so a wallet asks the chain itself for anything newer.
  app.get('/logs', (c) => c.json({ to: toHex(cursor - 1n), logs: logs.filter((l) => BigInt(l.blockNumber) < cursor).sort((a, b) => Number(BigInt(a.blockNumber) - BigInt(b.blockNumber)) || Number(a.logIndex) - Number(b.logIndex)) } satisfies History));
  app.get('/labels/:n{[0-9]+}/status', (c) => {
    const n = BigInt(c.req.param('n')), i = labels.findIndex((l) => l.label === n || BigInt(l.leaf) === n);
    return c.json({ status: i < 0 ? 'unknown' : i < approved ? 'approved' : 'pending' });
  });
  app.get('/public-key', (c) => c.json({ publicKey: bytesToHex(x25519.getPublicKey(hexToBytes(s.viewingKey))) }));
  app.notFound((c) => c.json({ error: 'not_implemented' }, 501)); // the SDK then reads events from the chain itself
  await run();
  const server = serve({ fetch: app.fetch, port: s.port, hostname: s.host ?? '127.0.0.1' }), timer = setInterval(run, s.scanMs);
  return { app, stop: () => { clearInterval(timer); server.close(); } };
}
