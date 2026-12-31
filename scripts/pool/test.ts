// Tests a payment request on a private copy of BSC testnet: a payer funds somebody else's address through our test pool, and the
// chain shows neither of them. Uses the pool, the approval service and 0xbow's relayer as deployed. Usage: pnpm e2e:pool
import type { ChildProcess } from 'node:child_process';
import { parseEther, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { newSeed } from '@outis/core';
import { PoolWallet } from '@outis/pool';
import { connect } from '../lib/networks.ts';
import { ANVIL, copy as n, d, start, stop } from './copy.ts';

const root = new URL('../../', import.meta.url), t0 = Date.now();
const log = (m: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}  ${m}`), check = (ok: boolean, what: string) => { log(`${ok ? 'ok   ' : 'WRONG'} ${what}`); if (!ok) throw new Error(what); };
const running: ChildProcess[] = [];
let code = 1;
try {
  const pub = await start(running);
  log('A copy of testnet, with the pool’s services');

  // The copy fetches each piece of a contract's state from testnet the first time it is needed, which can take longer than the relayer waits.
  const patiently = async <T>(f: () => Promise<T>): Promise<T> => { for (let i = 1; ; i++) try { return await f(); } catch (e) { if (i === 4 || !/timed out/.test(String(e))) throw e; } };
  const c = { ...d, chainId: 97, rpcUrl: ANVIL, official: false }, circuits = { directory: new URL('vendor/pool-circuits', root).pathname };
  const payerKey = generatePrivateKey(), payer = connect(n, payerKey).wallet, mine = privateKeyToAccount(generatePrivateKey()).address, mineKey = generatePrivateKey(), me = connect(n, mineKey).wallet, seed = newSeed();
  await pub.request({ method: 'anvil_setBalance' as never, params: [payer.account.address, `0x${parseEther('1').toString(16)}`] as never });
  const asked = parseEther('0.02');
  const { request, state } = await (await PoolWallet.open(c, seed, me.account.address, circuits)).request(asked);
  check(!JSON.stringify(request).toLowerCase().includes(me.account.address.slice(2).toLowerCase()), 'the request does not contain the address of whoever asks');

  const theirs = await PoolWallet.open(c, newSeed(), payer.account.address, circuits, payer);
  await theirs.deposit(parseEther('0.03')); log('The payer deposited 0.03 BNB');
  let [note] = await theirs.ready();
  while (!note) { await new Promise((r) => setTimeout(r, 1000)); [note] = await theirs.ready(); }
  const paid = await patiently(() => theirs.pay(note!, JSON.parse(JSON.stringify(request)))); log(`Paid inside the pool: ${paid}`);
  const seen = JSON.stringify(await pub.getTransactionReceipt({ hash: paid }), (_, v) => (typeof v === 'bigint' ? `0x${v.toString(16)}` : v)).toLowerCase(), tx = await pub.getTransaction({ hash: paid }), all = seen + tx.input.toLowerCase();
  const inside = (v: string) => all.includes(v.toLowerCase());
  check(!inside(payer.account.address.slice(2)) && !inside(me.account.address.slice(2)) && !inside(asked.toString(16).padStart(64, '0')) && tx.from.toLowerCase() === d.relayerAddress.toLowerCase(), 'the payment shows no payer, no recipient and no amount');

  const again = await PoolWallet.open(c, seed, me.account.address, circuits, me, state);
  let got; for (let i = 0; !got && i < 30; i++) { [got] = await again.ready(); await new Promise((r) => setTimeout(r, 1000)); }
  check(got?.value === asked, 'whoever asked finds the exact amount, from the saved state alone');
  const out = await patiently(() => again.withdraw(got!, mine)); log(`Withdrawn: ${out.hash}, fee ${out.fee}`);
  check(await pub.getBalance({ address: mine }) === out.received && await pub.getBalance({ address: me.account.address }) === 0n, 'and withdraws it without ever holding BNB for fees');
  code = 0;
} catch (e) { console.error(e); } finally { stop(running); process.exit(code); }
