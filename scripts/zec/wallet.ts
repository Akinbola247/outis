// Creates the Zcash wallet that receives customers' ZEC, and gives the gateway only its viewing key.
// Usage: pnpm zec:wallet <test|main>      Keep data/zcash-owner-* off the server: it can spend.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { ZingoWallet } from '../../apps/gateway/src/zcash.ts';

const net = process.argv[2];
if (net !== 'test' && net !== 'main') throw new Error('Choose test or main.');
const root = new URL('../../', import.meta.url), dir = new URL(`data/zcash-owner-${net}`, root).pathname, env = new URL('.env', root);
const bin = process.env.ZINGO_CLI ?? new URL('vendor/zcash/bin/zingolib-cli', root).pathname;
if (!existsSync(bin)) throw new Error('Build the wallet first: pnpm zec:build');
const w = new ZingoWallet(bin, dir, net, net === 'main' ? 'https://zec.rocks:443' : 'https://testnet.zec.rocks:443');
if (!w.exists) await w.command(['height'], true); // the first run creates the wallet and finds today's block
const { ufvk, birthday } = await w.command(['export_ufvk'], false);
const old = existsSync(env) ? readFileSync(env, 'utf8') : '';
if (/^ZCASH_VIEWING_KEY=/m.test(old)) console.log('.env already has a ZCASH_VIEWING_KEY, so it was left alone.');
else { appendFileSync(env, `ZCASH_VIEWING_KEY=${ufvk}\nZCASH_BIRTHDAY=${birthday}\n`, { mode: 0o600 }); console.log('Wrote the viewing key to .env.'); }
console.log(`Receiving address: ${await w.address()}`);
console.log(`Write down the recovery phrase:  ${bin} --chain ${net}net --offline --data-dir ${dir} recovery_info`);
