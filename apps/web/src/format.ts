// Text helpers small enough for the first screen, which shows before the wallet code has loaded.
export function short(e: unknown): string {
  let x = e as { shortMessage?: string; message?: string; cause?: unknown };
  while (/^(connection error|fetch failed)/i.test(x.message ?? '') && x.cause) x = x.cause as typeof x; // libraries hide what happened behind these
  return (x.shortMessage ?? x.message ?? String(e)).split('\n')[0]!.slice(0, 240);
}
/** Micro-dollars to text. Small charges keep all six digits so a receipt always adds up; the rest is rounded to a cent. */
export function usd(v: bigint | string, exact = false): string {
  const small = exact || (BigInt(v) < 10_000n && BigInt(v) > 0n);
  const n = small ? BigInt(v) : BigInt(v) + 5_000n, whole = n / 1_000_000n, rest = (n % 1_000_000n).toString().padStart(6, '0');
  return `$${whole.toLocaleString('en-US')}.${small ? rest : rest.slice(0, 2)}`;
}
/** An exact amount without needless zeros: $5.00, $2.50, $0.0005. */
export const money = (v: bigint | string) => usd(v, true).replace(/(\.\d\d\d*?)0+$/, '$1');
/** Reads what someone typed as dollars, down to a millionth. Null if it is not an amount above zero. */
export function micro(text: string): bigint | null {
  const m = text.trim().replace(/^\$\s*/, '').match(/^(\d{0,9})(?:[.,](\d{0,6}))?$/);
  if (/[1-9]\d*,\d{3}$/.test(text.trim())) return null; // 1,000 could mean one or a thousand
  const v = m && (m[1] || m[2]) ? BigInt(m[1] || 0) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0')) : 0n;
  return v > 0n ? v : null;
}
/** Shows enough of an address to compare two, and not enough to give one away in a screenshot. */
export const mask = (a: string) => (a.includes(':') ? `${a.split(':').slice(0, 2).join(':')}:…` : `${a.split('.').slice(0, 2).join('.')}.•.•`);
