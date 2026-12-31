// The wallet: keys, balances, funding steps, questions and exits. State lives in this browser only.
import { CREDIT_DID, createProver, GatewayError, deriveSeed, funderAbi, MAX_BODY, newSeed, OutisClient, ownerHash, ownerSecret, PrivateAI, proveExit, proveIssue, toSolidity, wirePoint, vaultAbi, CallFailed,
  type Circuit, type CreditInfo, type Message, type Note, type Receipt, type ZecOrder } from '@outis/core';
import type { PoolConfig, PoolNote, PoolRequest, PoolWallet } from '@outis/pool';
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, formatEther, http, keccak256, parseAbi, toHex, type Address, type Hex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { Credits, type CardJob, type FreeJob } from './credits.ts';
import { micro, money, short, usd } from './format.ts';
import { forget, keep, type Key } from './safe.ts';
import { connect, connectWith, install, nameFlows, routed } from './net.ts';

export { micro, money, short, usd };

export interface Config {
  network: string; chainId: number; rpcUrl: string; explorer: string; vault: Address; funder: Address; swapRouter: Address; token: Address; testToken: boolean; window: number;
  gatewayUrl: string; pool: (PoolConfig & { minDepositBNB: string; official: boolean }) | null; faucet: string | null; credit?: CreditInfo; /** Nym exits our server found working lately. */ exits?: string[]; provider?: 'near' | 'test';
  /** Test network only: our server hands out test BNB for a $1 run. */ practice?: boolean; /** Transactions anyone can look up. */ proof?: Proven[];
}
export interface Proven { what: string; hash: Hex }
/** `asked` waits for somebody else to pay. `pay` is the other side of that: this wallet pays for someone it does not know. */
export type Via = 'pool' | 'straight' | 'zec' | 'asked' | 'pay';
export type Step = 'send' | 'zec' | 'link' | 'gift' | 'credit' | 'pool' | 'approval' | 'withdraw' | 'deposit' | 'claim' | 'done';
export interface Funding { salt: number; amount: string; via: Via; step: Step; txs: { label: string; hash: Hex }[]; order?: ZecOrder; /** What the payer is given, on both sides. */ request?: PoolRequest; /** The secrets that find the payment. */ secrets?: string; /** The payment may have gone out already. */ tried?: boolean; error?: string; /** When the current step began. */ since?: number; /** Paid with test BNB from our server. */ practice?: boolean; /** The BNB asked for, in wei. What is on screen and what the wallet waits for are this one number. */ need?: { wei: string; at: number } }
export interface Purse { salt: number; start: string; note: Stored; expiry: number }
export interface Allowance { id: string; name: string; start: Stored; limit: string; spent: string; calls: number; takenBack?: boolean }
export interface Exit { nullifier: string; balance: string; to: Address; readyAt: number; salt: number; startTx: Hex; doneTx?: Hex; cancelled?: boolean }
export interface Turn { q: string; a?: string; receipt?: Receipt; error?: string }
export interface Chat { id: string; title: string; at: number; turns: Turn[] }
/** What a question is waiting for. */
export type Stage = 'connect' | 'credit' | 'prepare' | 'answer' | 'check';
export type Stored = Omit<Note, 'did' | 'bal' | 'sig'> & { did: string; bal: string; sig?: { R8x: string; R8y: string; S: string } };
export interface State {
  v: 1; seed: string; nextSalt: number; role: 'purse' | 'allowance'; name?: string;
  funding: Funding | null; purses: Purse[]; allowances: Allowance[]; exits: Exit[]; free: FreeJob | null; cards: CardJob[]; model?: string;
  /** Signed in with Google at least once. */ google?: boolean;
  /** This Google account already had its credit. It may have a backup to restore. */ offered?: { backup: string | null; credited?: boolean };
  /** Lets this browser save backups with the Google account it signed in with. */ writer?: string;
  /** The key that locks backups, and the hash of the newest one. */ safe?: Key & { base: string | null; error?: string };
  /** Asked not to be reminded about backups. */ later?: boolean; /** The next backup may replace one that can't be opened. */ fresh?: boolean;
  /** What the newest backup covers. */ saved?: { how: 'file' | 'google'; mark: string[] };
  /** What the getting-started list cannot tell from the rest. */ tour?: { checked?: boolean; /** Funded through Privacy Pools or with shielded ZEC. */ private?: boolean; hidden?: boolean };
  notice?: string; chats: Chat[]; asking: { chat: string; stage: Stage; since: number } | null;
}
const RECALL = 12 * 1024, ROOM = MAX_BODY / 2 - 8192, size = (t: string) => new TextEncoder().encode(t).length;
const same = (a: Stored, b: Stored) => a.seed === b.seed && a.did === b.did;
const pack = (n: Note): Stored => ({ ...n, did: String(n.did), bal: String(n.bal), sig: n.sig && { R8x: String(n.sig.R8x), R8y: String(n.sig.R8y), S: String(n.sig.S) } });
export const unpack = (n: Stored): Note => ({ ...n, did: BigInt(n.did), bal: BigInt(n.bal), sig: n.sig && { R8x: BigInt(n.sig.R8x), R8y: BigInt(n.sig.R8y), S: BigInt(n.sig.S) } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** For questions that are asked again and again anyway: a few lost answers in a row are not worth stopping for. */
async function patiently<T>(ask: () => Promise<T>): Promise<T> { for (let i = 1; ; i++) try { return await ask(); } catch (e) { if (i === 5) throw e; await sleep(3000); } }
const swapAbi = parseAbi(['function getAmountsIn(uint256,address[]) view returns (uint256[])', 'function WETH() view returns (address)']);
const STEP = 10n ** 15n; // 0.001 BNB
const roundDown = (v: bigint) => (v / STEP) * STEP;
const DEPOSIT_GAS = 1_200_000n, EXIT_GAS = 700_000n;

export class Engine {
  state: State; readonly client: OutisClient; readonly ai: PrivateAI; readonly credits = new Credits(this);
  readonly #listeners = new Set<() => void>(); readonly #key: string; #over = false; readonly #pub; readonly #chain; #funding = false;
  readonly prover = createProver({ wasm: async (c: Circuit) => `/circuits/${c}.wasm`, zkey: async (c: Circuit) => `/circuits/${c}.zkey`, vk: async (c: Circuit) => (await fetch(`/circuits/${c}.vk.json`)).json() });

  constructor(readonly config: Config, invite?: { name: string; note: Stored }) {
    this.#key = `outis/${config.vault}/${invite ? `allowance/${invite.note.seed.slice(0, 12)}` : 'purse'}`;
    const read = (k: string) => JSON.parse(localStorage.getItem(k) ?? 'null'), saved = read(this.#key);
    this.state = { v: 1, seed: newSeed(), nextSalt: 1, role: invite ? 'allowance' : 'purse', name: invite?.name, funding: null,
      purses: invite ? [{ salt: 0, start: invite.note.bal, note: invite.note, expiry: 0 }] : [], allowances: [], exits: [], free: null, cards: [], ...saved,
      chats: read(`${this.#key}/chats`) ?? (saved?.turns?.length ? [{ id: crypto.randomUUID(), title: titleOf(saved.turns[0].q), at: Date.now(), turns: saved.turns }] : []), asking: null };
    if (saved?.turns) { // from before there were several conversations
      localStorage.setItem(`${this.#key}/chats`, JSON.stringify(this.state.chats));
      delete (this.state as { turns?: unknown }).turns;
    }
    // Logging out in one tab logs out the others, or they would write the wallet back.
    addEventListener('storage', (e) => { if ((e.key === this.#key || e.key === null) && e.newValue === null) this.#leave(); });
    this.client = new OutisClient(config.gatewayUrl, async (...a) => {
      const paying = String(a[0]).endsWith('/v1/call');
      if (paying) this.#stage('answer');
      const r = await fetch(...a);
      if (paying) this.#stage('check');
      return r;
    }, this.prover);
    this.ai = new PrivateAI(this.client);
    const p = config.pool;
    nameFlows([[config.gatewayUrl, 'Outis gateway'], [`${config.gatewayUrl}/ai/`, 'Hardware proof (gateway)'], [`${config.gatewayUrl}/v1/call`, 'Question'], [`${config.gatewayUrl}/v1/credit`, 'Free credit'], [`${config.gatewayUrl}/v1/card`, 'Card payment status'], [`${config.gatewayUrl}/v1/backup`, 'Encrypted backup'], [`${config.gatewayUrl}/v1/seen`, 'Address check'], [`${config.gatewayUrl}/v1/practice`, 'Test BNB'], [config.rpcUrl, 'BNB Chain'],
      ['https://api.trustedservices.intel.com', 'Hardware proof (Intel)'], ['https://certificates.trustedservices.intel.com', 'Hardware proof (Intel)'], ['https://kdsintf.amd.com', 'Hardware proof (AMD)'], ['https://nras', 'Hardware proof (NVIDIA)'],
      ...(p ? [[p.aspUrl, 'Privacy Pools approval'], [p.relayerUrl, 'Privacy Pools relayer']] as [string, string][] : [])]);
    // What could name someone. The rest carries only proofs that nobody can tell apart, and sealed questions.
    const money = [config.rpcUrl, ...(p ? [p.aspUrl, p.relayerUrl] : []), ...['backup', 'card', 'zec', 'claim', 'practice', 'seen?named'].map((x) => `${config.gatewayUrl}/v1/${x}`)];
    connectWith({ exits: config.exits ?? [], test: `${config.gatewayUrl}/v1/info`, names: (url, init) => money.some((x) => url.startsWith(x)) || (url === `${config.gatewayUrl}/v1/credit` && String(init?.body).includes('"idToken":')) });
    install(this.ai.wrap(routed));
    this.#chain = defineChain({ id: config.chainId, name: config.network, nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 }, rpcUrls: { default: { http: [config.rpcUrl] } } });
    this.#pub = createPublicClient({ chain: this.#chain, transport: this.#transport(), pollingInterval: 3000 });
  }
  #transport() { return http(this.config.rpcUrl, { timeout: 90_000, retryCount: 3 }); }
  /** Loads what the first question needs into the browser's cache, while the mixnet is still connecting. */
  async warm() { for (const c of ['issue', 'spend']) for (const e of ['wasm', 'zkey']) await fetch(`/circuits/${c}.${e}`).then((r) => r.arrayBuffer()).catch(() => {}); }
  /** The first request to a server takes 10 to 20 seconds through the mixnet, and money has its own connection. This gets both over with
   * before anyone waits for it, but after their first question. */
  async reachChain() { if (this.state.role === 'allowance') return; while (this.state.asking || !(this.state.purses.length || this.state.funding)) await sleep(1000); await patiently(() => this.#pub.getBlockNumber()).catch(() => {}); }
  subscribe = (l: () => void) => { this.#listeners.add(l); return () => { this.#listeners.delete(l); }; };
  get = () => this.state;
  update(f: (s: State) => void) {
    if (this.#over) return;
    const s = structuredClone(this.state), before = JSON.stringify(s.chats); f(s);
    const { chats, asking: _, ...wallet } = s;
    localStorage.setItem(this.#key, JSON.stringify(wallet)); // saved before anything else happens, so a crash never loses a balance
    // Conversations are kept apart from the money. When the browser runs out of room, the oldest ones go first.
    for (let text; (text = JSON.stringify(chats)) !== before;) try { localStorage.setItem(`${this.#key}/chats`, text); break; } catch { if (!chats.length) break; chats.splice(chats.indexOf(chats.reduce((a, b) => (a.at < b.at ? a : b))), 1); }
    this.state = s;
    this.#listeners.forEach((l) => l());
  }

  // ── Addresses this wallet controls. `in` receives BNB from outside. `out` is only ever paid by the pool. ──
  #account(kind: 'in' | 'out', salt: number) { return privateKeyToAccount(`0x${deriveSeed(this.state.seed, 'wallet', kind, salt)}`); }
  #wallet(kind: 'in' | 'out', salt: number) { return createWalletClient({ chain: this.#chain, transport: this.#transport(), account: this.#account(kind, salt) }); }
  fundingAddress(salt = this.state.funding?.salt ?? this.state.nextSalt) { return this.#account('in', salt).address; }
  #payer(f: { via: Via }) { return f.via === 'pool' || f.via === 'asked' ? 'out' as const : 'in' as const; }

  /** Public RPC servers disagree about the gas price, sometimes several times over, so this takes the middle of what five answers say. */
  async #gasPrice(): Promise<bigint> { const p = await Promise.all([1, 2, 3, 4, 5].map(() => this.#pub.getGasPrice())); return p.sort((a, b) => (a < b ? -1 : 1))[2]!; }
  async bnbNeeded(amount: bigint, viaPool: boolean): Promise<bigint> {
    const { swapRouter: address, token } = this.config;
    const weth = await this.#pub.readContract({ address, abi: swapAbi, functionName: 'WETH' });
    const [[swap], gas] = await Promise.all([this.#pub.readContract({ address, abi: swapAbi, functionName: 'getAmountsIn', args: [amount * 10n ** 12n, [weth, token]] }), this.#gasPrice()]);
    const need = swap! * 105n / 100n + gas * (viaPool ? 9_000_000n : 3_000_000n);
    const floor = viaPool ? BigInt(Math.round(Number(this.config.pool!.minDepositBNB) * 1e18)) + gas * 5_000_000n : 0n;
    const v = need > floor ? need : floor;
    return roundDown(v) + STEP;
  }

  // ── Fund ──
  startFunding(amount: bigint, via: Via, practice = false, request?: PoolRequest) {
    this.update((s) => { s.funding = { salt: s.nextSalt++, amount: String(amount), via, step: via === 'zec' ? 'zec' : via === 'asked' ? 'link' : 'send', txs: [], since: Date.now(), practice, request }; });
    void this.runFunding();
  }
  /** The request sits after the #, like an Allowance. It names no address. */
  payLink() { return `${location.origin}/#pay=${btoa(JSON.stringify({ amount: this.state.funding!.amount, request: this.state.funding!.request })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`; }
  cancelFunding() { this.update((s) => { if (s.funding?.step === 'send' || s.funding?.step === 'link' || (s.funding?.step === 'zec' && !Number(s.funding.order?.received))) s.funding = null; }); }
  /** Carries funding forward from whatever step it reached, including after a reload. */
  async runFunding() {
    if (this.#funding || !this.state.funding) return;
    this.#funding = true;
    try {
      this.update((s) => { if (s.funding) s.funding.error = undefined; });
      for (let step = '', tries = 0; this.state.funding && this.state.funding.step !== 'done';) {
        if (this.state.funding.step !== step) { step = this.state.funding.step; tries = 0; }
        // Every step can be repeated, so a lost packet or a relayer's bad moment should not need a person.
        try { await this.#fundStep(this.state.funding); } catch (e) { if (++tries === 3 || this.state.funding?.step !== step) throw e; await sleep(8000 * tries); }
      }
      this.update((s) => { s.funding = null; });
    } catch (e) {
      this.update((s) => { if (s.funding) s.funding.error = short(e); });
    } finally { this.#funding = false; }
  }
  /** What a payer sends: the request itself, the pool's and the relayer's fees, and at least what the pool accepts. */
  #toPay(value: bigint, gas: bigint) { const v = value + gas * 10_000_000n, least = BigInt(Math.round(Number(this.config.pool!.minDepositBNB) * 1e18)) + gas * 5_000_000n; return roundDown(v > least ? v : least) + STEP; }
  #next(step: Step, label?: string, hash?: Hex) { this.update((s) => { Object.assign(s.funding!, { step, since: Date.now() }); if (hash) s.funding!.txs.push({ label: label!, hash }); }); }
  /** The pool session that saw the approval, kept for the withdrawal. Opening another through the mixnet takes a minute or more. */
  #open?: { salt: number; w: PoolWallet; note: PoolNote };
  async #pool(salt: number, withSigner: boolean) {
    const [{ PoolWallet }, c] = [await import('@outis/pool'), this.config.pool!];
    const f = this.state.funding, asked = f?.salt === salt && f.via === 'asked'; // whoever was paid by somebody else signs once, and the relayer sends it
    return PoolWallet.open({ ...c, chainId: this.config.chainId, rpcUrl: this.config.rpcUrl }, deriveSeed(this.state.seed, 'pool', salt), this.fundingAddress(salt),
      { urls: [`${location.origin}/pool-circuits`] }, withSigner || asked ? this.#wallet('in', salt) : undefined, asked ? f.secrets : undefined);
  }
  async #fundStep(f: Funding) {
    if (f.step === 'zec' || f.step === 'credit') return this.#zecStep(f);
    const amount = BigInt(f.amount), gas = await this.#gasPrice(), balance = (k: 'in' | 'out') => this.#pub.getBalance({ address: this.#account(k, f.salt).address });
    if (f.step === 'send') {
      let refused: Error | undefined;
      if (!f.need || (Date.now() - f.need.at > 1_800_000 && (await patiently(() => balance('in'))) === 0n)) {
        const wei = String(await patiently(async () => f.via === 'pay' ? this.#toPay(BigInt(f.request!.amount), gas) : this.bnbNeeded(amount, f.via === 'pool')));
        this.update((s) => { if (s.funding) s.funding.need = { wei, at: Date.now() }; });
        if (!this.state.funding) return;
      }
      const asked = BigInt(this.state.funding!.need!.wei), need = asked * 98n / 100n;
      if (f.practice && (await balance('in')) < need) try { await patiently(async () => { try { await this.client.practiceBnb(this.fundingAddress(f.salt), asked); } catch (e) { if (e instanceof GatewayError && e.status !== 500) refused = e; else throw e; } }); if (refused) throw refused; } catch (e) {
        // Out of test BNB: the same deposit goes on with BNB from anywhere else.
        this.update((s) => { if (s.funding) s.funding.practice = false; s.notice = short(e); });
      }
      while (this.state.funding && (await patiently(() => balance('in'))) < need) await sleep(3000);
      if (this.state.funding) this.#next(f.via === 'straight' ? 'deposit' : 'pool');
    } else if (f.step === 'pool') {
      const value = roundDown((await balance('in')) - gas * 4_000_000n); // round amounts are harder to match up
      if (value <= 0n) throw new Error('There is not enough BNB left to deposit.');
      this.#next('approval', 'Into Privacy Pools', await (await this.#pool(f.salt, true)).deposit(value));
    } else if (f.step === 'approval') {
      const w = await this.#pool(f.salt, false); // no signer from here on, so nothing touches the funding address again
      let note: PoolNote | undefined;
      while (this.state.funding && !([note] = await patiently(() => w.ready()))[0]) await sleep(5000);
      if (this.state.funding && note) { this.#open = { salt: f.salt, w, note }; this.#next(f.via === 'pay' ? 'gift' : 'withdraw'); }
    } else if (f.step === 'link') {
      let w: PoolWallet;
      if (!f.request) {
        // A tenth more than today's price needs, because nobody knows when it will be paid. What is left over stays with this wallet.
        const wei = roundDown((await patiently(() => this.bnbNeeded(amount, false))) * 110n / 100n + gas * 3_000_000n) + STEP;
        w = await this.#pool(f.salt, true);
        const { request, state } = await w.request(wei);
        this.update((s) => { if (s.funding) Object.assign(s.funding, { request, secrets: state }); });
      } else w = await this.#pool(f.salt, true);
      let note: PoolNote | undefined;
      while (this.state.funding && !([note] = await patiently(() => w.ready()))[0]) {
        const until = this.state.funding.request?.expiresAt;
        if (until && Date.now() > Number(until) + 3_600_000) throw new Error('Nobody paid this link in time. Cancel it and make a new one.');
        await sleep(Date.now() - (this.state.funding.since ?? 0) < 600_000 ? 20_000 : 300_000); // it can take days, and every look needs a mixnet connection
      }
      if (this.state.funding && note) { this.#open = { salt: f.salt, w, note }; this.#next('withdraw'); }
    } else if (f.step === 'gift') {
      const open = this.#open?.salt === f.salt ? this.#open : undefined, value = BigInt(f.request!.amount);
      this.#open = undefined;
      const w = open?.w ?? await this.#pool(f.salt, false), note = open?.note ?? (await w.ready()).find((x) => x.value > value);
      if (!note && !f.tried) throw new Error('The pool deposit is not ready yet.');
      // If it was tried and the money is gone from the pool, only the answer got lost.
      if (note) { this.update((s) => { if (s.funding) s.funding.tried = true; }); await w.pay(note, f.request!); }
      this.#next('done');
      this.update((s) => { s.notice = `Paid ${usd(amount)} for somebody. It reaches them in a few minutes. BNB Chain doesn’t show whom you paid or how much.`; });
    } else if (f.step === 'withdraw') {
      if ((await balance('out')) > 0n) return this.#next('deposit');
      const open = this.#open?.salt === f.salt ? this.#open : undefined;
      this.#open = undefined; // good for one try: after a failure, everything is read again
      const w = open?.w ?? await this.#pool(f.salt, false), note = open?.note ?? (await w.ready())[0];
      if (!note) throw new Error('The pool deposit is not ready yet.');
      this.#next('deposit', 'Out to a fresh address', (await w.withdraw(note, this.#account('out', f.salt).address, await this.bnbNeeded(amount, false))).hash);
    } else if (f.step === 'deposit') {
      const first = await this.#firstNote(f), from = this.#wallet(this.#payer(f), f.salt);
      if (!(await this.#expiry(first.did))) {
        const have = await balance(this.#payer(f)), oh = ownerHash(this.state.seed, BigInt(f.salt)), { proof, note } = await proveIssue(this.prover, first), value = have - DEPOSIT_GAS * gas;
        const args = [amount, oh, BigInt(f.salt), note.x, note.y, toSolidity(proof), (await this.#pub.getBlock()).timestamp + 1800n] as const;
        await this.#pub.simulateContract({ address: this.config.funder, abi: funderAbi, functionName: 'depositBNB', account: from.account, gas: DEPOSIT_GAS, gasPrice: gas,
          value, args });
        const data = encodeFunctionData({ abi: funderAbi, functionName: 'depositBNB', args });
        this.#next('claim', 'Into the Purse', await this.#broadcast(from, { to: this.config.funder, data, value, gas: DEPOSIT_GAS, gasPrice: gas }));
      } else this.#next('claim');
    } else {
      const first = await this.#firstNote(f), note = await this.client.claim(first), expiry = Number(await this.#sure(() => this.#expiry(first.did)));
      this.addPurse(f.salt, note, expiry);
      this.update((s) => { s.funding!.step = 'done'; if (f.via !== 'straight') s.tour = { ...s.tour, private: true }; });
    }
  }
  /** The gateway makes the deposit after the ZEC arrives. `ownerHash` still gives this wallet alone the right to withdraw it. */
  async #zecStep(f: Funding) {
    const show = (order: ZecOrder) => this.update((s) => { if (s.funding) s.funding.order = order; });
    if (f.step === 'zec' && (!f.order || (f.order.received === '0' && f.order.expires * 1000 < Date.now()))) {
      const first = await this.#firstNote(f), { proof, note } = await proveIssue(this.prover, first);
      const o = await this.client.orderZec({ amount: f.amount, ownerHash: String(ownerHash(this.state.seed, BigInt(f.salt))), salt: String(f.salt), note: wirePoint(note), proof, gasTo: this.#account('out', f.salt).address });
      if (!this.state.funding) return;
      show(o);
    }
    for (;;) {
      await sleep(10_000);
      if (!this.state.funding) return;
      const o = await this.client.zecOrder(this.state.funding.order!.id);
      if (!this.state.funding) return;
      show(o);
      if (o.state === 'deposited') return this.#next('claim', 'Into the Purse', (o.tx as Hex | null) ?? undefined);
      if (o.state === 'paid' && f.step === 'zec') return this.#next('credit');
      if (o.state === 'waiting' && o.received === '0' && o.expires * 1000 < Date.now()) return; // ask again for a fresh price
    }
  }
  /** Pays from a browser wallet such as MetaMask. The extension shows its own confirmation, and uses its own connection. */
  async payWithWallet() {
    const wallet = (globalThis as { ethereum?: { request(q: { method: string; params?: unknown[] }): Promise<any> } }).ethereum!, f = this.state.funding!, chainId = toHex(this.config.chainId);
    const [from] = await wallet.request({ method: 'eth_requestAccounts' });
    await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] }).catch((e) => {
      if (e.code !== 4902) throw e;
      return wallet.request({ method: 'wallet_addEthereumChain', params: [{ chainId, chainName: this.config.chainId === 97 ? 'BSC Testnet' : 'BNB Smart Chain', rpcUrls: [this.config.rpcUrl], nativeCurrency: this.#chain.nativeCurrency, blockExplorerUrls: [this.config.explorer] }] });
    });
    await wallet.request({ method: 'eth_sendTransaction', params: [{ from, to: this.fundingAddress(f.salt), value: toHex(BigInt(f.need!.wei)) }] });
  }
  /** Opens the NoirWallet browser extension. It asks the user before it sends anything. */
  async payWithNoir() {
    const { NoirZcashWalletAdapter } = await import('@rhea-finance/zcash-wallet-adapter/noir-wallet'), o = this.state.funding!.order!;
    const noir = new NoirZcashWalletAdapter({ network: this.config.chainId === 97 ? 'testnet' : 'mainnet' });
    await noir.connect();
    await noir.signAndSendTransaction({ to: o.address, amount: zec(BigInt(o.zat) - BigInt(o.received)), memo: o.memo, fundingSource: 'shielded' });
  }
  async #firstNote(f: Funding): Promise<Note> {
    const oh = ownerHash(this.state.seed, BigInt(f.salt)), sender = f.via === 'zec' ? (await this.client.info()).operator : this.#account(this.#payer(f), f.salt).address;
    const did = f.via === 'zec' ? await this.#pub.readContract({ address: this.config.vault, abi: vaultAbi, functionName: 'depositId', args: [sender, oh, BigInt(f.salt)] })
      : await this.#pub.readContract({ address: this.config.funder, abi: funderAbi, functionName: 'depositId', args: [sender, oh, BigInt(f.salt)] });
    return { seed: this.state.seed, did, index: 0, bal: BigInt(f.amount) };
  }
  /** Zero while the deposit is not onchain. */
  async #expiry(did: bigint) { return (await this.#pub.readContract({ address: this.config.vault, abi: vaultAbi, functionName: 'deposits', args: [did] }))[2]; }
  async #readyAt(nullifier: bigint) { return (await this.#pub.readContract({ address: this.config.vault, abi: vaultAbi, functionName: 'exits', args: [nullifier] }))[2]; }
  /** For something known to be onchain: asks again while the RPC server that answered has not seen it yet. */
  async #sure(read: () => Promise<bigint>) {
    for (let i = 0; i < 10; i++, await new Promise((r) => setTimeout(r, 2000))) { const at = await read(); if (at) return at; }
    throw new Error('BNB Chain does not show this yet. Try again in a minute.');
  }
  async #mined(hash: Hex) { const r = await this.#pub.waitForTransactionReceipt({ hash }); if (r.status !== 'success') throw new Error(`The transaction failed onchain: ${hash}`); return hash; }

  // ── Balance ──
  get balance() { return this.state.purses.reduce((t, p) => t + BigInt(p.note.bal), 0n); }
  /** The part with a deposit behind it. Credit can only be spent. */
  get withdrawable() { return this.state.purses.filter(isDeposit).reduce((t, p) => t + BigInt(p.note.bal), 0n); }
  addPurse(salt: number, note: Note, expiry: number) {
    this.update((s) => { const p = { salt, start: String(note.bal), note: pack(note), expiry }; if (!s.purses.some((x) => same(x.note, p.note))) s.purses.push(p); });
  }
  /** Catches up with calls whose answer never arrived. */
  async sync() {
    for (const [i, p] of this.state.purses.entries()) {
      const s = await this.client.sync(unpack(p.note));
      if (s.calls) this.update((x) => { x.purses[i]!.note = pack(s.note); });
    }
    await Promise.all(this.state.allowances.filter((a) => !a.takenBack).map(async (a) => {
      const s = await this.client.sync(unpack(a.start));
      this.update((x) => { Object.assign(x.allowances.find((y) => y.id === a.id)!, { spent: String(s.spent), calls: s.calls }); });
    }));
  }

  // ── Allowances ──
  async giveAllowance(name: string, amount: bigint): Promise<string> {
    const p = this.state.purses.find((x) => BigInt(x.note.bal) >= amount);
    if (!p) throw new Error('No single balance in the Purse holds that much.');
    const { child, rest } = await this.client.split(unpack(p.note), amount), id = crypto.randomUUID();
    this.update((s) => { s.purses.find((x) => same(x.note, p.note))!.note = pack(rest); s.allowances.push({ id, name, start: pack(child), limit: String(amount), spent: '0', calls: 0 }); });
    return this.inviteLink(id);
  }
  /** The secret sits after the #, which browsers never send to a server. */
  inviteLink(id: string) {
    const a = this.state.allowances.find((x) => x.id === id)!;
    return `${location.origin}/#allowance=${btoa(JSON.stringify({ name: a.name, note: a.start })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
  }
  /** Moves what an Allowance has left back to the Purse. The old link stops working. */
  async takeBack(id: string) {
    const a = this.state.allowances.find((x) => x.id === id)!, s = await this.client.sync(unpack(a.start));
    if (s.state !== 'ready') throw new Error('This Allowance is in the middle of a call. Try again in a moment.');
    const parent = this.state.purses.find((p) => p.note.did === a.start.did)!;
    // The holder knows every secret derived from the link, so the money moves to one derived from this wallet's seed.
    const { child } = await this.client.split(s.note, s.note.bal, deriveSeed(this.state.seed, 'taken back', id));
    this.update((x) => {
      Object.assign(x.allowances.find((y) => y.id === id)!, { takenBack: true, spent: String(s.spent), calls: s.calls });
      x.purses.push({ salt: parent.salt, start: String(child.bal), note: pack(child), expiry: parent.expiry });
    });
  }

  // ── Ask ──
  #stage(stage: Stage) { this.update((s) => { if (s.asking) s.asking.stage = stage; }); }
  /** Puts the question on screen at once and answers it as soon as the network and a balance are ready. Returns the conversation. */
  ask(q: string, chat: string = crypto.randomUUID(), /** Replaces this turn and what follows it. */ again?: number): string {
    let at = 0;
    this.update((s) => {
      let c = s.chats.find((x) => x.id === chat);
      if (!c) s.chats.unshift(c = { id: chat, title: titleOf(q), at: 0, turns: [] });
      if (again !== undefined) c.turns.length = again;
      c.at = Date.now(); at = c.turns.push({ q }) - 1;
      s.asking = { chat, stage: 'connect', since: Date.now() };
    });
    void this.#answer(q, chat, at).finally(() => this.update((s) => { s.asking = null; }));
    return chat;
  }
  async #answer(q: string, chat: string, at: number) {
    const turns = () => this.state.chats.find((c) => c.id === chat)?.turns ?? [];
    const set = (v: Partial<Turn>) => this.update((s) => { Object.assign(s.chats.find((c) => c.id === chat)?.turns[at] ?? {}, v); });
    try {
      if (size(q) > ROOM) throw new Error(`That is too long for one question. The limit is about ${Math.floor(ROOM / 1024)} KB of text.`);
      await connect();
      // The slowest part of a first question, so it runs beside the rest. If it fails, the question tries again and says why.
      void this.client.info().then(({ models: m }) => this.ai.verify((m.find((x) => x.id === this.state.model) ?? m[0]!).id)).catch(() => {});
      if (this.state.free?.step === 'claim') { this.#stage('credit'); await this.credits.run(); }
      const { models } = await this.client.info(), model = models.find((m) => m.id === this.state.model) ?? models[0]!, cap = BigInt(model.cap);
      // Credit goes first, because it cannot be withdrawn, then whatever expires soonest.
      const p = this.state.purses.filter((x) => BigInt(x.note.bal) >= cap).sort((a, b) => a.expiry - b.expiry)[0];
      if (!p) throw new Error(`A question holds up to ${usd(cap)} while it runs, and no balance here has that much. Add funds and ask again.`);
      const messages: Message[] = [{ role: 'user', content: q }];
      for (let room = Math.min(ROOM - size(q), RECALL), i = at - 1; i >= 0 && at - i <= 6; i--) { // the last few turns, newest first: every one is paid for again
        const t = turns()[i]!; if (t.a === undefined) continue;
        if ((room -= size(t.q) + size(t.a)) < 0) break;
        messages.unshift({ role: 'user', content: t.q }, { role: 'assistant', content: t.a });
      }
      this.#stage('prepare');
      const mine = (s: State) => s.purses.find((x) => same(x.note, p.note))!;
      const r = await this.ai.ask({ get: () => unpack(mine(this.state).note), set: (n: Note) => this.update((s) => { mine(s).note = pack(n); }) }, model.id, messages);
      set({ a: r.text, receipt: r.receipt });
    } catch (e) {
      const charged = e instanceof CallFailed ? e.charged : 0n;
      set({ error: `${short(e)}${charged ? ` You were charged ${usd(charged)}.` : ''}` });
      if (!(e instanceof CallFailed)) await this.sync().catch(() => {});
    }
  }
  deleteChat(id: string) { this.update((s) => { s.chats = s.chats.filter((c) => c.id !== id); }); }

  // ── Walk away ──
  async walkAway(to: Address) {
    const key = await this.client.key();
    for (const p of this.state.purses.filter(isDeposit)) {
      const n = unpack(p.note);
      if (n.bal === 0n) { this.update((s) => { s.purses = s.purses.filter((x) => x.note.seed !== p.note.seed || x.note.did !== p.note.did); }); continue; }
      const e = await proveExit(this.prover, key, n, ownerSecret(this.state.seed, BigInt(p.salt)), to);
      const hash = await this.#send(p.salt, encodeFunctionData({ abi: vaultAbi, functionName: 'startExit', args: [e.did, e.balance, e.nullifier, to, toSolidity(e.proof)] }), EXIT_GAS);
      // If no server shows it in time, the exit still started: assume the full window instead of losing track of it.
      const readyAt = await this.#sure(() => this.#readyAt(e.nullifier)).catch(() => Math.ceil(Date.now() / 1000) + this.config.window);
      this.update((s) => {
        s.purses = s.purses.filter((x) => x.note.seed !== p.note.seed || x.note.did !== p.note.did);
        s.exits.push({ nullifier: String(e.nullifier), balance: String(e.balance), to, readyAt: Number(readyAt), salt: p.salt, startTx: hash });
      });
    }
  }
  async finishExits() {
    // One click also covers exits that are about to be ready: parts of one balance start a few seconds apart.
    for (const e of this.state.exits.filter((x) => !x.doneTx && !x.cancelled && x.readyAt * 1000 < Date.now() + 60_000).sort((a, b) => a.readyAt - b.readyAt)) {
      await new Promise((r) => setTimeout(r, Math.max(0, e.readyAt * 1000 + 3000 - Date.now())));
      const readyAt = await this.#readyAt(BigInt(e.nullifier));
      const set = (v: Partial<Exit>) => this.update((s) => { Object.assign(s.exits.find((x) => x.nullifier === e.nullifier)!, v); });
      if (readyAt === 0n) { set({ cancelled: true }); continue; }
      set({ doneTx: await this.#send(e.salt, encodeFunctionData({ abi: vaultAbi, functionName: 'finishExit', args: [BigInt(e.nullifier)] }), 200_000n) });
    }
  }
  /** Exit gas comes from the BNB left over at the address that funded the Purse. */
  async #send(salt: number, data: Hex, gas: bigint): Promise<Hex> {
    const gasPrice = await this.#gasPrice();
    for (const kind of ['out', 'in'] as const) {
      const w = this.#wallet(kind, salt);
      if ((await this.#pub.getBalance({ address: w.account.address })) < gas * gasPrice) continue;
      await this.#pub.call({ account: w.account, to: this.config.vault, data, gas });
      return this.#broadcast(w, { to: this.config.vault, data, value: 0n, gas, gasPrice });
    }
    throw new Error(`Exiting needs about ${formatEther(gas * gasPrice)} BNB for fees. Send it to ${this.#account('out', salt).address}.`);
  }
  readonly #nonces = new Map<string, number>();
  /**
   * Sends a transaction once, however often the network has to be asked. Public RPC servers lag behind each other, so one may hand
   * out a transaction number that is already used, and an answer can get lost on the way back through the mixnet.
   */
  async #broadcast(w: { account: PrivateKeyAccount }, tx: { to: Address; data: Hex; value: bigint; gas: bigint; gasPrice: bigint }): Promise<Hex> {
    const { address } = w.account;
    for (let i = 1; ; i++) {
      const nonce = Math.max(await this.#pub.getTransactionCount({ address, blockTag: 'pending' }), this.#nonces.get(address) ?? 0);
      const raw = await w.account.signTransaction({ ...tx, nonce, type: 'legacy', chainId: this.config.chainId }), hash = keccak256(raw);
      try { await this.#pub.sendRawTransaction({ serializedTransaction: raw }); } catch (e) {
        await sleep(3000);
        const arrived = await this.#pub.getTransaction({ hash }).catch(() => null);
        if (!arrived) { if (i === 5) throw e; continue; }
      }
      this.#nonces.set(address, nonce + 1);
      return this.#mined(hash);
    }
  }

  // ── Backup ──
  /** Names every balance and Allowance, so a backup that misses one can be recognised. Spending does not make a backup old. */
  #marks(s: State) { return [...s.purses.map((p) => p.note.seed + p.note.did), ...s.allowances.map((a) => a.id)]; }
  #missing(marks: string[]) { return marks.some((m) => !this.state.saved?.mark.includes(m)); }
  mark() { return [...this.#marks(this.state), ...this.#coming(this.state)]; }
  /** Something is not in the newest backup yet. */
  get unsaved() { return this.state.role === 'purse' && this.#missing(this.mark()); }
  get needsBackup() { return !this.credits.on && this.state.role === 'purse' && this.state.purses.some((p) => BigInt(p.start) >= 1_000_000n) && this.#missing(this.#marks(this.state)); }
  /** Money on its way. A backup made now can still bring it back. */
  #coming({ funding: f, cards, exits }: State) { return [...(f ? [`funding:${f.salt}${f.secrets ? ':asked' : ''}`] : []), ...cards.filter((c) => c.since).map((c) => `card:${c.id}`), ...exits.filter((x) => !x.doneTx && !x.cancelled).map((x) => `exit:${x.nullifier}`)]; }
  saved(how: 'file' | 'google', mark = this.mark(), base?: string) { if (how === 'file' && this.credits.on) return; this.update((s) => { s.saved = { how, mark }; if (s.safe && base) s.safe.base = base; }); }
  backup(withChats = true) { const { chats, asking: _, safe, writer, later, fresh, offered, ...wallet } = this.state; return JSON.stringify(withChats ? { ...wallet, chats } : wallet); }
  restore(text: string, how: 'file' | 'google', base?: string, key?: Key) {
    const s = JSON.parse(text) as State, now = this.state;
    if (s.v !== 1 || !/^[0-9a-f]{64}$/.test(s.seed) || !Array.isArray(s.purses)) throw new Error('That is not an Outis backup file.');
    // Credit carries its own secrets, so what is here now moves along. A deposit can only be withdrawn with the seed it was made with.
    const tied = now.funding || now.cards.some((c) => c.since) || now.exits.some((x) => !x.doneTx && !x.cancelled) || now.purses.some((p) => isDeposit(p) && BigInt(p.note.bal) > 0n) || now.allowances.some((a) => !a.takenBack && a.start.did !== String(CREDIT_DID));
    if (tied && s.seed !== now.seed) throw new Error('This browser holds a deposit of its own, and restoring would replace it. Log out here first, or use another browser profile.');
    const chats = [...now.chats, ...(s.chats ?? []).filter((c) => !now.chats.some((x) => x.id === c.id))];
    const purses = [...now.purses, ...s.purses.filter((p) => !now.purses.some((x) => same(x.note, p.note)))], allowances = [...now.allowances, ...s.allowances.filter((a) => !now.allowances.some((x) => x.id === a.id))];
    // The other browser may have kept going, so new addresses start from a number it cannot have reached.
    this.update((x) => Object.assign(x, s, { purses, allowances, chats, asking: null, free: null, offered: undefined, google: how === 'google' || s.google || x.google, saved: { how, mark: [...this.#marks(s), ...this.#coming(s)] }, funding: s.funding ?? x.funding, nextSalt: Date.now(),
      ...(base && (key ?? x.safe) ? { safe: { ...(key ?? x.safe!), base, error: undefined } } : {}) }));
  }

  // ── Log out ──
  /** Why logging out has to wait, if it does. */
  get busy(): string | null {
    const f = this.state.funding;
    if (this.state.free?.step === 'claim' && !this.state.free.error) return 'Your credit is still arriving. Log out when it is here.';
    if (this.state.asking) return 'An answer is still on its way. Log out when it has arrived.';
    if (f && f.step !== 'send' && f.step !== 'link' && !(f.step === 'zec' && !Number(f.order?.received))) return 'Your deposit is still on its way. Log out when it has arrived.';
    return null;
  }
  /** Something here would be lost with this browser's copy. Someone with an Allowance still has the link. */
  get atRisk() {
    const s = this.state;
    if (s.role === 'allowance') return false;
    const money = s.purses.some((p) => BigInt(p.note.bal) > 0n) || s.allowances.some((a) => !a.takenBack) || this.#coming(s).length > 0;
    return money && this.#missing([...this.#marks(s), ...this.#coming(s)]);
  }
  /** Removes this wallet and its conversations from the browser and starts again from the first screen. */
  logOut(/** Someone else uses this browser too, so coming back takes the passkey or passphrase again. */ shared = false) {
    if (this.busy) throw new Error(this.busy);
    if (this.state.safe) (shared ? forget : keep)(this.state.safe);
    localStorage.removeItem(`${this.#key}/chats`); localStorage.removeItem(this.#key);
    this.#leave();
  }
  #leave() { this.#over = true; location.replace('/'); }
}
const isDeposit = (p: Purse) => p.note.did !== String(CREDIT_DID);
const titleOf = (q: string) => { const t = q.trim().replace(/\s+/g, ' '); return t.length > 48 ? `${t.slice(0, 47).trimEnd()}…` : t; };
/** Zatoshis to ZEC, without trailing zeros. */
export const zec = (zat: bigint) => `${zat / 100_000_000n}.${(zat % 100_000_000n).toString().padStart(8, '0')}`.replace(/\.?0+$/, '');
/** A payment link any Zcash wallet understands (ZIP 321). */
export const zecLink = (o: ZecOrder) => `zcash:${o.address}?amount=${zec(BigInt(o.zat) - BigInt(o.received))}&memo=${btoa(o.memo).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
