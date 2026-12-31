// Wires the parts together. Used by main.ts and by the tests.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createPublicClient, createWalletClient, defineChain, http, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { NoteSigner, vaultAbi, wireSignature, type GatewayInfo } from '@outis/core';
import { nodeArtifacts } from '@outis/core/node';
import { createApp, settleInterrupted } from './app.ts';
import { VaultChain } from './chain.ts';
import { CreditDesk, type CreditSettings } from './credit.ts';
import { Store } from './db.ts';
import { PracticeDesk } from './practice.ts';
import type { Provider } from './providers.ts';
import { ZecDesk, type ZecWallet } from './zcash.ts';

export interface ZecSettings { network: 'main' | 'test'; wallet: ZecWallet; price: () => Promise<bigint>; confirmations: number; pollMs: number; spreadBps?: bigint }
export interface Settings {
  port: number; host?: string; database: string; rpcUrl: string; chainId: number; vault: Address; funder: Address | null; fromBlock: bigint;
  operatorKey: Hex; noteSigningKey: string; provider: Provider; scanMs: number; logRange?: bigint; zcash: ZecSettings | null; credit?: Omit<CreditSettings, 'secret' | 'log'>; /** Test BNB for practice deposits, at most this often a day. */ practicePerDay?: number; /** The most answers may cost in a day, in micro-dollars. */ aiPerDay?: bigint; pool?: Record<string, string>; web?: string; /** Written by scripts/nym/exits.ts. */ exitsFile?: string; log?: (m: string) => void;
}
export async function startGateway(s: Settings) {
  const log = s.log ?? ((m) => console.log(m));
  const chain = defineChain({ id: s.chainId, name: 'bnb', nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 }, rpcUrls: { default: { http: [s.rpcUrl] } } });
  const transport = http(s.rpcUrl, { retryCount: 3, timeout: 20_000 });
  const pub = createPublicClient({ chain, transport, pollingInterval: 1000 });
  const account = privateKeyToAccount(s.operatorKey), signer = new NoteSigner(s.noteSigningKey);
  const read = (functionName: any) => pub.readContract({ address: s.vault, abi: vaultAbi, functionName } as any) as Promise<any>;
  const [chainId, domain, x, y, operator, token] = await Promise.all([pub.getChainId(), read('domain'), read('signerX'), read('signerY'), read('operator'), read('token')]);
  if (chainId !== s.chainId) throw new Error(`The RPC is on chain ${chainId}, not ${s.chainId}.`);
  if (x !== signer.publicKey.x || y !== signer.publicKey.y) throw new Error('NOTE_SIGNING_KEY does not match this vault.');
  if (operator !== account.address) throw new Error('OPERATOR_KEY is not the operator of this vault.');

  const store = new Store(s.database), models = await s.provider.models();
  settleInterrupted(store, signer, domain);
  const vault = new VaultChain(pub, createWalletClient({ chain, transport, account }), s.vault, store, s.fromBlock, log, s.logRange);
  await vault.scan();
  const credit = new CreditDesk(store, nodeArtifacts, (p) => wireSignature(signer.sign(domain, p)), { ...(s.credit ?? { free: 0n, freePerDay: 0, open: false, google: null, stripe: null }), secret: s.noteSigningKey, log });
  if (s.practicePerDay && s.chainId === 56) throw new Error('Practice deposits are for testnet only.');
  const practice = s.practicePerDay ? new PracticeDesk(store, vault, s.practicePerDay) : undefined;
  const info: GatewayInfo = {
    chainId, vault: s.vault, funder: s.funder, token, domain: domain.toString(), signer: { x: x.toString(), y: y.toString() },
    operator, provider: s.provider.kind, testSigner: s.provider.testSigner, models, zcash: s.zcash?.network ?? null, credit: credit.info, practice: !!practice,
  };
  const zec = s.zcash && new ZecDesk(store, vault, nodeArtifacts, s.zcash.wallet, await s.zcash.wallet.address(), { price: s.zcash.price, confirmations: s.zcash.confirmations, spreadBps: s.zcash.spreadBps ?? 100n, log });
  const app = createApp({ store, chain: vault, provider: s.provider, signer, artifacts: nodeArtifacts, models, info, log, pool: s.pool, zec: zec ?? undefined, credit, practice, aiPerDay: s.aiPerDay });
  if (s.web) {
    const web = s.web, exits = async (): Promise<{ address: string; node: unknown }[]> => { try { return JSON.parse(await readFile(s.exitsFile!, 'utf8')).filter((x: { node?: unknown }) => x.node); } catch { return []; } };
    // The same for every visitor, so the first screen can show what is on offer before the mixnet is up.
    app.get('/config.json', async (c) => c.json({ ...JSON.parse(await readFile(join(web, 'config.json'), 'utf8')), credit: credit.info, provider: info.provider, practice: info.practice,
      exits: (await exits()).map((x) => x.address) }));
    // Their entries from Nym's directory, in the directory's own format.
    app.get('/nym/exits.json', async (c) => { const data = (await exits()).map((x) => x.node); return c.json({ pagination: { total: data.length, page: 0, size: data.length }, data }); });
    app.use('*', async (c, next) => { await next(); if (c.res.ok) c.header('cache-control', /^\/assets\//.test(c.req.path) ? 'public, max-age=31536000, immutable' : /circuits\//.test(c.req.path) ? 'public, max-age=86400' : 'no-cache'); });
    app.use('*', serveStatic({ root: web, precompressed: true }));
  }
  const server = serve({ fetch: app.fetch, port: s.port, hostname: s.host ?? '127.0.0.1' });
  // Collects the vendors' records before anyone needs them. The first time takes up to half a minute, because AMD limits how fast it answers.
  const collect = () => (async () => { for (const m of models) await app.request(`/ai/v1/attestation/report?${new URLSearchParams({ model: m.id, provider: 'near', signing_algo: 'ed25519', nonce: randomBytes(32).toString('hex'), packed: '1' })}`); })().catch((e) => log(`Could not collect hardware evidence yet: ${e.message}`));
  const again = s.provider.kind === 'near' ? setInterval(collect, 61 * 60_000) : undefined;
  if (again) void collect(); // only now: the app takes no more routes after its first request
  const stopWatch = vault.start(s.scanMs), stopZec = zec?.start(s.zcash!.pollMs), forget = setInterval(() => store.forgetAnswers(), 3_600_000);
  return { app, info, store, vault, zec, stop: () => { stopWatch(); stopZec?.(); clearInterval(forget); clearInterval(again); server.close(); store.db.close(); } };
}
