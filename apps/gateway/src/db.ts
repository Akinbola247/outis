// One row per spent note. The row is the operator's evidence if someone later exits with an old balance.
import { DatabaseSync } from 'node:sqlite';
import type { WireSignature, WireSpend, WireSplit } from '@outis/core';

export type NoteRow =
  | { kind: 'spend'; state: 'pending'; request: WireSpend }
  | { kind: 'spend'; state: 'done'; request: WireSpend; refund: string; signature: WireSignature; response: string | null }
  | { kind: 'split'; state: 'done'; request: WireSplit; signatures: [WireSignature, WireSignature] };

export class Store {
  readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS notes (nullifier TEXT PRIMARY KEY, kind TEXT NOT NULL, state TEXT NOT NULL, request TEXT NOT NULL,
        refund TEXT, signatures TEXT, response TEXT, day INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS deposits (did TEXT PRIMARY KEY, expiry INTEGER NOT NULL, swept INTEGER NOT NULL DEFAULT 0) STRICT;`);
  }
  // Only the day is stored, never the time, so the database cannot be matched against network logs.
  static today = () => Math.floor(Date.now() / 86_400_000);
  /** Claims a note. False if it was already spent; the primary key makes this safe under concurrency. */
  claim(nullifier: string, kind: 'spend' | 'split', request: WireSpend | WireSplit, signatures?: [WireSignature, WireSignature]): boolean {
    return this.db.prepare('INSERT OR IGNORE INTO notes (nullifier, kind, state, request, signatures, day) VALUES (?,?,?,?,?,?)')
      .run(nullifier, kind, kind === 'split' ? 'done' : 'pending', JSON.stringify(request), signatures ? JSON.stringify(signatures) : null, Store.today()).changes === 1;
  }
  settle(nullifier: string, refund: string, signature: WireSignature, response: string | null) {
    const r = this.db.prepare("UPDATE notes SET state='done', refund=?, signatures=?, response=? WHERE nullifier=? AND state='pending'")
      .run(refund, JSON.stringify([signature]), response, nullifier);
    if (r.changes !== 1) throw new Error('This note was already settled.');
  }
  note(nullifier: string): NoteRow | undefined {
    const r = this.db.prepare('SELECT * FROM notes WHERE nullifier=?').get(nullifier) as any;
    if (!r) return undefined;
    const request = JSON.parse(r.request), sigs = r.signatures ? JSON.parse(r.signatures) : null;
    if (r.kind === 'split') return { kind: 'split', state: 'done', request, signatures: sigs };
    return r.state === 'pending' ? { kind: 'spend', state: 'pending', request }
      : { kind: 'spend', state: 'done', request, refund: r.refund, signature: sigs[0], response: r.response };
  }
  pending(): string[] { return this.db.prepare("SELECT nullifier FROM notes WHERE state='pending'").all().map((r: any) => r.nullifier); }
  /** Answers are kept for a day so a dropped connection can be retried, then deleted. */
  forgetAnswers() { this.db.prepare('UPDATE notes SET response=NULL WHERE response IS NOT NULL AND day < ?').run(Store.today() - 1); }
  get(key: string): string | undefined { return (this.db.prepare('SELECT value FROM meta WHERE key=?').get(key) as any)?.value; }
  set(key: string, value: string) { this.db.prepare('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value); }
  /** What answers cost today, in micro-dollars. One total for everyone. */
  spentToday(): bigint { const [day, sum] = (this.get('ai') ?? '').split(':'); return Number(day) === Store.today() ? BigInt(sum!) : 0n; }
  addSpent(cost: bigint) { this.set('ai', `${Store.today()}:${this.spentToday() + cost}`); }
  addDeposit(did: string, expiry: number) { this.db.prepare('INSERT OR IGNORE INTO deposits (did, expiry) VALUES (?,?)').run(did, expiry); }
  expired(now: number): string[] { return this.db.prepare('SELECT did FROM deposits WHERE swept=0 AND expiry<=?').all(now).map((r: any) => r.did); }
  markSwept(did: string) { this.db.prepare('UPDATE deposits SET swept=1 WHERE did=?').run(did); }
}
