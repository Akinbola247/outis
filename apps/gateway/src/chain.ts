// Watches the vault. Answers dishonest exits before their window closes and collects expired deposits.
import { erc20Abi, parseAbiItem, type Account, type Address, type Chain, type Hex, type PublicClient, type Transport, type WalletClient } from 'viem';
import { toSolidity, vaultAbi, big, type Point } from '@outis/core';
import type { Store } from './db.ts';

const EXIT = parseAbiItem('event ExitStarted(uint256 indexed nullifier, uint64 indexed did, uint64 balance, address to, uint64 readyAt)');
const DEPOSIT = parseAbiItem('event Deposited(uint64 indexed did, uint64 amount, uint256 ownerHash, uint256 noteX, uint256 noteY, uint64 expiry)');

const OVERLAP = 250n;

export class VaultChain {
  /** Exits seen but not yet safe to forget: the note could still turn up as spent. */
  readonly #open = new Map<string, number>();
  readonly #notes = new Map<string, Point>();
  #scanning?: Promise<void>;
  lastScan = 0; retryMs = 3000;
  constructor(readonly pub: PublicClient, readonly wallet: WalletClient<Transport, Chain, Account>, readonly vault: Address,
    readonly store: Store, readonly fromBlock: bigint, readonly log: (m: string) => void, readonly range = 1000n) {}

  read(functionName: any, args: any[] = []): Promise<any> { return this.pub.readContract({ address: this.vault, abi: vaultAbi, functionName, args } as any); }

  /** The first note of a deposit, or undefined if the deposit is not onchain yet. */
  async depositNote(did: bigint): Promise<Point | undefined> {
    const k = did.toString();
    // The scan already running may have started before this deposit, so look a second time.
    for (let i = 0; i < 2 && !this.#notes.has(k) && !this.store.get(`note:${k}`); i++) await this.scan();
    const saved = this.#notes.get(k) ?? (this.store.get(`note:${k}`) ? JSON.parse(this.store.get(`note:${k}`)!) : undefined);
    return saved && { x: BigInt(saved.x), y: BigInt(saved.y) };
  }
  /** A note that is cashed out, or being cashed out, must not also pay for a call. */
  async isExiting(nullifier: bigint): Promise<boolean> {
    const [used, exit] = await Promise.all([this.read('used', [nullifier]), this.read('exits', [nullifier])]);
    return used || exit[2] !== 0n;
  }
  #last: Promise<unknown> = Promise.resolve();
  /** One transaction at a time, so two never pick the same nonce. */
  #inTurn<T>(f: () => Promise<T>): Promise<T> { const p = this.#last.then(f, f); this.#last = p.catch(() => {}); return p; }
  async #mined(what: string, hash: Hex): Promise<Hex> {
    const r = await this.pub.waitForTransactionReceipt({ hash });
    if (r.status !== 'success') throw new Error(`${what} reverted: ${hash}`);
    return hash;
  }
  send(functionName: string, args: unknown[]): Promise<Hex> {
    return this.#inTurn(async () => {
      const { request } = await this.pub.simulateContract({ address: this.vault, abi: vaultAbi, functionName, args, account: this.wallet.account } as any);
      return this.#mined(functionName, await this.wallet.writeContract(request as any));
    });
  }
  balanceOf(token: Address): Promise<bigint> { return this.pub.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [this.wallet.account.address] }); }
  approve(token: Address, amount: bigint) {
    return this.#inTurn(async () => {
      const { account } = this.wallet, args = [this.vault, amount] as const;
      if ((await this.pub.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [account.address, this.vault] })) >= amount) return;
      await this.#mined('approve', await this.wallet.writeContract({ address: token, abi: erc20Abi, functionName: 'approve', args, account, chain: this.wallet.chain }));
    });
  }
  /** To an address without BNB. Public RPC servers now and then refuse a good transaction, so look whether it arrived and try again. */
  async #transfer(to: Address, value: bigint) {
    for (let i = 1; ; i++) try { await this.#mined('transfer', await this.wallet.sendTransaction({ to, value, account: this.wallet.account, chain: this.wallet.chain })); return; } catch (e) {
      this.log(`Transfer attempt ${i} failed: ${(e as { details?: string }).details ?? (e as Error).message.split('\n')[0]}`);
      await new Promise((r) => setTimeout(r, this.retryMs));
      if ((await this.pub.getBalance({ address: to })) > 0n) return;
      if (i === 4) throw e;
    }
  }
  /** Sends BNB to an address that has none, and keeps `reserve` for the operator's own work. False if there is not enough. */
  giveBnb(to: Address, value: bigint, reserve: bigint): Promise<boolean> {
    return this.#inTurn(async () => {
      const [has, mine] = await Promise.all([to, this.wallet.account.address].map((address) => this.pub.getBalance({ address })));
      if (has! > 0n) return true;
      if (mine! < value + reserve) return false;
      await this.#transfer(to, value);
      return true;
    });
  }
  /** Enough BNB for one exit, for an address that has none. */
  giveGas(to: Address) {
    return this.#inTurn(async () => {
      if ((await this.pub.getBalance({ address: to })) > 0n) return;
      await this.#transfer(to, (await this.pub.getGasPrice()) * 2_000_000n);
    });
  }

  /** Reads new events and answers dishonest exits. Callers that arrive during a scan wait for it. */
  scan(): Promise<void> { return (this.#scanning ??= this.#scan().finally(() => { this.#scanning = undefined; })); }
  async #scan(): Promise<void> {
    const head = await this.pub.getBlockNumber({ cacheTime: 0 });
    // A public RPC is many servers. One that is behind can report no events for blocks it has not seen, and a missed exit
    // could cost money, so every scan reads the last OVERLAP blocks (about 2 minutes) again. Seeing an event twice is harmless.
    const next = BigInt(this.store.get('cursor') ?? this.fromBlock);
    let from = next - OVERLAP > this.fromBlock ? next - OVERLAP : this.fromBlock;
    while (from <= head) {
      const to = from + this.range - 1n < head ? from + this.range - 1n : head;
      const logs = await this.pub.getLogs({ address: this.vault, events: [EXIT, DEPOSIT], fromBlock: from, toBlock: to, strict: true });
      for (const l of logs) {
        if (l.eventName === 'Deposited') {
          const p = { x: l.args.noteX.toString(), y: l.args.noteY.toString() };
          this.#notes.set(l.args.did.toString(), { x: l.args.noteX, y: l.args.noteY });
          this.store.set(`note:${l.args.did}`, JSON.stringify(p));
          this.store.addDeposit(l.args.did.toString(), Number(l.args.expiry));
        } else {
          this.store.set(`exit:${l.args.nullifier}`, String(l.args.readyAt));
          this.#open.set(l.args.nullifier.toString(), Number(l.args.readyAt));
        }
      }
      from = to + 1n;
      this.store.set('cursor', from.toString());
    }
    await this.#answerExits();
    this.lastScan = Date.now();
  }
  /** One exit that cannot be answered right now must not hold up the others. The next scan tries it again. */
  async #answerExits() {
    for (const [nf, readyAt] of this.#open) await this.#answerExit(nf, readyAt).catch((e) => this.log(`Could not answer exit ${nf} yet: ${e.shortMessage ?? e.message}`));
  }
  async #answerExit(nf: string, readyAt: number) {
    if (Date.now() / 1000 > readyAt + 3600) { this.#open.delete(nf); this.store.db.prepare('DELETE FROM meta WHERE key=?').run(`exit:${nf}`); return; }
    const row = this.store.note(nf);
    if (!row || row.state === 'pending') return;
    if ((await this.read('exits', [BigInt(nf)]))[2] === 0n) { this.#open.delete(nf); return; }
    const q = row.request, proof = toSolidity(q.proof);
    const hash = row.kind === 'spend'
      ? await this.send('challengeSpend', [BigInt(nf), big(row.request.cmax, 'cmax'), BigInt(row.refund), BigInt(row.request.note.x), BigInt(row.request.note.y), proof])
      : await this.send('challengeSplit', [BigInt(nf), row.request.notes.flatMap((p) => [BigInt(p.x), BigInt(p.y)]), proof]);
    this.#open.delete(nf);
    this.log(`Cancelled a dishonest exit: ${hash}`);
  }
  async sweepExpired() {
    const grace = 3 * Number(await this.read('window'));
    for (const did of this.store.expired(Math.floor(Date.now() / 1000) - grace)) {
      const [left, pending] = await this.read('deposits', [BigInt(did)]);
      if (left > pending) this.log(`Collected an expired deposit: ${await this.send('sweep', [BigInt(did)])}`);
      if (pending === 0n || left === 0n) this.store.markSwept(did);
    }
  }
  start(everyMs: number) {
    for (const r of this.store.db.prepare("SELECT key, value FROM meta WHERE key LIKE 'exit:%'").all() as any[]) this.#open.set(r.key.slice(5), Number(r.value));
    const loop = () => this.scan().catch((e) => this.log(`Chain scan failed: ${e.shortMessage ?? e.message}`));
    const timers = [setInterval(loop, everyMs), setInterval(() => this.sweepExpired().catch((e) => this.log(`Sweep failed: ${e.shortMessage ?? e.message}`)), 3_600_000)];
    void loop();
    return () => timers.forEach(clearInterval);
  }
}
