// Test network only: enough test BNB for a small deposit, so that trying the private route needs no faucet and no wallet.
// It ties the funding address to us, which is what Privacy Pools then breaks.
import { isAddress } from 'viem';
import { big } from '@outis/core';
import type { VaultChain } from './chain.ts';
import { Store } from './db.ts';
import { Refused } from './refused.ts';

/** The most one practice run may take, and what always stays with the operator to answer dishonest exits. */
export const PRACTICE_MAX = 3n * 10n ** 15n, PRACTICE_RESERVE = 12n * 10n ** 15n;
export class PracticeDesk {
  constructor(private readonly store: Store, private readonly chain: VaultChain, private readonly perDay: number) {}
  async give(q: { to?: unknown; value?: unknown }): Promise<{ sent: true }> {
    let value: bigint;
    try { value = big(q?.value, 'value'); } catch (e) { throw new Refused(400, (e as Error).message); }
    if (typeof q.to !== 'string' || !isAddress(q.to)) throw new Refused(400, 'That is not a BNB Chain address.');
    if (value === 0n || value > PRACTICE_MAX) throw new Refused(400, 'A practice deposit is about a dollar.');
    // Counted before sending, so that requests arriving together cannot pass the limit. The address is onchain anyway.
    const day = `practice:${Store.today()}`, again = `practice:${q.to.toLowerCase()}`, given = Number(this.store.get(day) ?? 0);
    if (!this.store.get(again)) {
      if (given >= this.perDay) throw new Refused(503, 'Today’s test BNB has all been given out. Send your own from the faucet, or come back tomorrow.');
      this.store.set(day, String(given + 1)); this.store.set(again, '1');
    }
    if (!(await this.chain.giveBnb(q.to, value, PRACTICE_RESERVE))) throw new Refused(503, 'We are out of test BNB. Send your own from the faucet.');
    return { sent: true };
  }
}
