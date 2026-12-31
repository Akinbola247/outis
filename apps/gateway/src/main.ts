// Starts the gateway from environment variables and a file in deployments/.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRemoteJWKSet } from 'jose';
import type { Hex } from 'viem';
import { stripe } from './credit.ts';
import { nearProvider, testProvider } from './providers.ts';
import { startGateway, type ZecSettings } from './server.ts';
import { marketPrice, ZingoWallet } from './zcash.ts';

const root = new URL('../../../', import.meta.url);
try { process.loadEnvFile(new URL('.env', root)); } catch { /* environment is set some other way */ }
const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`Set ${k}. See .env.example.`); return v; };
const network = process.env.OUTIS_NETWORK ?? 'bsc-testnet';
const d = JSON.parse(readFileSync(new URL(`deployments/${network}.json`, root), 'utf8'));
const nearKey = process.env.NEARAI_API_KEY;
if (!nearKey && d.chainId === 56) throw new Error('Mainnet needs NEARAI_API_KEY. The test model must never take real money.');
const models = (process.env.OUTIS_MODELS ?? 'z-ai/glm-5.3-flash,deepseek-ai/DeepSeek-V4.1-Flash-1214').split(',');
const provider = nearKey ? nearProvider(nearKey, models, Number(process.env.MARGIN_BPS ?? 1000)) : testProvider(need('OPERATOR_KEY') as Hex);
if (!nearKey) console.warn('NEARAI_API_KEY is not set. Using the TEST model: answers are fake and prompts are not private.');
mkdirSync(new URL('data/', root), { recursive: true });
const poolFile = new URL(`deployments/${network}.pool.json`, root), pool = existsSync(poolFile) ? JSON.parse(readFileSync(poolFile, 'utf8')) : null;
const web = new URL('apps/web/dist', root);
const viewingKey = process.env.ZCASH_VIEWING_KEY, main = d.chainId === 56, fixed = process.env.ZEC_USD;
if (main && fixed) throw new Error('ZEC_USD fixes the ZEC price. It is for testnet only.');
const zcash: ZecSettings | null = viewingKey ? {
  network: main ? 'main' : 'test', confirmations: Number(process.env.ZCASH_CONFIRMATIONS ?? (main ? 8 : 2)), pollMs: 30_000,
  price: fixed ? async () => BigInt(Math.round(Number(fixed) * 1e6)) : marketPrice,
  wallet: new ZingoWallet(process.env.ZINGO_CLI ?? new URL('vendor/zcash/bin/zingolib-cli', root).pathname, new URL(`data/zcash-view-${network}`, root).pathname, main ? 'main' : 'test',
    process.env.ZCASH_SERVER ?? (main ? 'https://zec.rocks:443' : 'https://testnet.zec.rocks:443'), viewingKey, Number(process.env.ZCASH_BIRTHDAY ?? 1)),
} : null;
// Ways to start without BNB. Each one is off until its setting is there.
const google = process.env.GOOGLE_CLIENT_ID, card = process.env.STRIPE_SECRET_KEY, open = process.env.OPEN_CREDIT === '1';
if (main && open) throw new Error('OPEN_CREDIT gives credit to anyone. It is for testnet only.');
if (card && /_live_/.test(card) !== main) throw new Error(main ? 'Mainnet needs a live Stripe key.' : 'Testnet needs a Stripe test key, so nobody pays real money for test credit.');
const free = google || open ? BigInt(Math.round(Number(process.env.FREE_CREDIT ?? 0.25) * 1e6)) : 0n;
const g = await startGateway({
  port: Number(process.env.PORT ?? 8787), host: process.env.HOST ?? '0.0.0.0', database: new URL(`data/gateway-${network}-${d.vault.slice(2, 10).toLowerCase()}.sqlite`, root).pathname,
  rpcUrl: process.env.RPC_URL ?? d.rpcUrl, chainId: d.chainId, vault: d.vault, funder: d.funder ?? null, fromBlock: BigInt(d.fromBlock),
  operatorKey: need('OPERATOR_KEY') as Hex, noteSigningKey: need('NOTE_SIGNING_KEY'), provider, scanMs: Number(process.env.SCAN_MS ?? 5000),
  logRange: BigInt(process.env.LOG_RANGE ?? 1000), zcash,
  credit: { free, freePerDay: Number(process.env.FREE_CREDITS_PER_DAY ?? 100), open,
    google: google ? { clientId: google, keys: createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')) } : null, stripe: card ? stripe(card, need('PUBLIC_URL').replace(/\/$/, '')) : null },
  aiPerDay: nearKey && process.env.AI_PER_DAY ? BigInt(Math.round(Number(process.env.AI_PER_DAY) * 1e6)) : undefined,
  practicePerDay: Number(process.env.PRACTICE_PER_DAY ?? 0),
  pool: pool && !pool.official ? { asp: pool.aspUrl, relayer: pool.relayerUrl } : undefined, web: existsSync(web) ? web.pathname : undefined, exitsFile: new URL('data/nym-exits.json', root).pathname,
});
console.log(`Outis gateway on port ${process.env.PORT ?? 8787}, ${network}, vault ${d.vault}, provider ${provider.kind}`);
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { g.stop(); process.exit(0); });
