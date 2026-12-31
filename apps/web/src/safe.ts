// Locks a wallet with a passphrase before it leaves this browser. Whoever stores the result cannot read it, but could try
// passphrases against it, so each try is made slow and short passphrases are refused.
const ROUNDS = 600_000, bytes = (s: string) => new TextEncoder().encode(s);
const text64 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const from64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const MIN_PASSPHRASE = 12;
async function keyFor(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  const base = await crypto.subtle.importKey('raw', bytes(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(text: string, passphrase: string): Promise<string> {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Use at least ${MIN_PASSPHRASE} characters. A few random words work well.`);
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(passphrase, salt), bytes(text)));
  return `v1.${[salt, iv, body].map(text64).join('.')}`;
}
export async function unseal(sealed: string, passphrase: string): Promise<string> {
  const [v, ...parts] = sealed.split('.');
  if (v !== 'v1' || parts.length !== 3) throw new Error('That backup was made by another version of Outis.');
  const [salt, iv, body] = parts.map(from64) as [Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>];
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await keyFor(passphrase, salt), body)); } catch { throw new Error('That passphrase does not open this backup.'); }
}
