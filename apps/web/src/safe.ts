// Locks a wallet before it leaves this browser. The key comes from a passkey, so opening a backup takes one touch, or from a
// passphrase where passkeys can't do that. It is worked out once and kept with the wallet, so later backups need nobody.
const ROUNDS = 600_000, PAD = 8192, bytes = (s: string) => new TextEncoder().encode(s), random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const text64 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const from64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const MIN_PASSPHRASE = 12;
/** `head` starts every backup made with this key, and says how to get it again: `v1.<salt>` for a passphrase, `v2.<id>` for a passkey. */
export interface Key { head: string; key: string }
export const usesPasskey = (sealed: string) => sealed.startsWith('v2.');
export const opens = (sealed: string, k: Key) => sealed.startsWith(`${k.head}.`);

// Logging out removes the wallet and leaves its key here, so that the same browser opens the backup without asking again. The key
// alone is worth nothing: the backup it opens is only handed out after a sign-in with the same Google account.
const KEYS = 'outis/keys', keys = (): Key[] => { try { return JSON.parse(localStorage.getItem(KEYS) ?? '[]'); } catch { return []; } };
export const keep = ({ head, key }: Key) => localStorage.setItem(KEYS, JSON.stringify([{ head, key }, ...keys().filter((k) => k.head !== head)].slice(0, 5)));
export const forget = ({ head }: Key) => { const rest = keys().filter((k) => k.head !== head); if (rest.length) localStorage.setItem(KEYS, JSON.stringify(rest)); else localStorage.removeItem(KEYS); };
export const kept = (sealed: string) => keys().find((k) => opens(sealed, k));

const aes = (k: Key, use: 'encrypt' | 'decrypt') => crypto.subtle.importKey('raw', from64(k.key), 'AES-GCM', false, [use]);
/** The length would tell how much is in the wallet, so it is rounded up. */
export async function lock(text: string, k: Key): Promise<string> {
  const iv = random(12), plain = bytes(text), padded = new Uint8Array(Math.ceil(plain.length / PAD) * PAD).fill(32);
  padded.set(plain);
  return `${k.head}.${text64(iv)}.${text64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(k, 'encrypt'), padded)))}`;
}
export async function open(sealed: string, k: Key): Promise<string> {
  const [, , iv, body] = sealed.split('.') as [string, string, string, string];
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: from64(iv) }, await aes(k, 'decrypt'), from64(body)));
}

// ── Passphrase ──
/** Whoever stores the backup could try passphrases against it, so each try is made slow and short ones are refused. */
export async function fromPassphrase(passphrase: string, salt = text64(random(16))): Promise<Key> {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Use at least ${MIN_PASSPHRASE} characters. A few random words work well.`);
  const base = await crypto.subtle.importKey('raw', bytes(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return { head: `v1.${salt}`, key: text64(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: from64(salt), iterations: ROUNDS }, base, 256))) };
}

// ── Passkey ──
// A passkey can turn a fixed input into a secret that only it can make (the PRF extension). That secret never leaves this page.
const PRF = { prf: { eval: { first: bytes('outis/backup/v1') } } };
type Made = { prf?: { enabled?: boolean; results?: { first: BufferSource } } };
/** This device or browser has passkeys, but not ones that can lock anything. */
export class NoPasskey extends Error { constructor() { super('Passkeys on this device can’t lock a backup. Use a passphrase instead.'); } }
export async function hasPasskeys(): Promise<boolean> {
  if (!globalThis.PublicKeyCredential) return false;
  const can = await (PublicKeyCredential as { getClientCapabilities?: () => Promise<Record<string, boolean>> }).getClientCapabilities?.().catch(() => undefined);
  return can?.['extension:prf'] !== false && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
}
const touch = async (f: () => Promise<Credential | null>) => {
  try { return (await f()) as PublicKeyCredential; } catch (e) { throw (e as Error).name === 'NotAllowedError' ? new Error('That was cancelled. Nothing has changed.') : e; }
};
async function finish(id: string, secret: BufferSource): Promise<Key> {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return { head: `v2.${id}`, key: text64(new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: bytes('outis/backup/key') }, base, 256))) };
}
export async function newPasskey(): Promise<Key> {
  const c = await touch(() => navigator.credentials.create({ publicKey: { rp: { name: 'Outis', id: location.hostname }, user: { id: random(16), name: 'Outis backup', displayName: 'Outis backup' }, challenge: random(32),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { residentKey: 'required', userVerification: 'required' }, extensions: PRF as AuthenticationExtensionsClientInputs } }));
  const made = (c.getClientExtensionResults() as Made).prf, id = text64(new Uint8Array(c.rawId));
  if (made?.results?.first) return finish(id, made.results.first);
  if (made?.enabled) return fromPasskey(id); // some only answer when they are used, which is a second touch
  void (PublicKeyCredential as { signalUnknownCredential?: (o: object) => Promise<void> }).signalUnknownCredential?.({ rpId: location.hostname, credentialId: c.id }).catch(() => {});
  throw new NoPasskey();
}
export async function fromPasskey(id: string): Promise<Key> {
  const c = await touch(() => navigator.credentials.get({ publicKey: { rpId: location.hostname, challenge: random(32), userVerification: 'required', allowCredentials: [{ type: 'public-key', id: from64(id) }], extensions: PRF as AuthenticationExtensionsClientInputs } }));
  const secret = (c.getClientExtensionResults() as Made).prf?.results?.first;
  if (!secret) throw new NoPasskey();
  return finish(id, secret);
}

/** Gets the key of a backup again and opens it. */
export async function unlock(sealed: string, passphrase?: string): Promise<{ key: Key; text: string }> {
  const [v, how, ...rest] = sealed.split('.');
  if ((v !== 'v1' && v !== 'v2') || !how || rest.length !== 2) throw new Error('That backup was made by another version of Outis.');
  const key = v === 'v2' ? await fromPasskey(how) : await fromPassphrase(passphrase ?? '', how);
  try { return { key, text: await open(sealed, key) }; } catch { throw new Error(v === 'v2' ? 'That passkey does not open this backup.' : 'That passphrase does not open this backup.'); }
}
