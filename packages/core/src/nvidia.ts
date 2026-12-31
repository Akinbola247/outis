// NVIDIA signs each GPU verdict with a key that it replaces every few hours, and vouches for that key with a certificate. Checking the
// certificate against the one authority below makes it safe to take the key from anybody, including our gateway.
export interface VendorKey { kid: string; kty: string; crv: string; x: string; y: string; /** Certificate first, then whoever signed it. */ x5c?: string[] }

/** The public key of “NVIDIA Attestation Service GPU Intermediate 004”, valid until 8 December 2029. */
const AUTHORITY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwpjlEM5SlPois3V8CWQaYyMJDtmYa23nryEnJqi+kHZGTHY/RSsRUXrDnT6CQNCMTA8GBTMvOzCCWFf4UQKPbreqtDmYmcDxUn8ajfmXA8hTJGBJx7zIBWkrmMTIjVpvVnDnDoofBXV9LPKppB6vjTOPJfEe1TYV9BwdiGdpsaeJx/3caRXG6UWr2hAhLy6m1Er0jQJoPsTQglbIoSjxf65LBmStcJMuhPB3MnWMcnStjD/eXXOTr6qvNAjsQj4LI4FDfyU/Rq/YjV2qH/VtmSqmrAowA0XyE0uzfUkLKeyb+lLnU+bRWxSqe4AisKY41IEBFKNyZFkx4gbkawWVhQIDAQAB';
const NAME = 'NVIDIA Attestation Service GPU ', EC = 'EC', P384 = 'P-384', LEEWAY = 300_000;
const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

interface Part { tag: number; /** Where it starts, header included. */ from: number; body: number; end: number }
/** One element of a DER file. */
function part(b: Uint8Array, from: number): Part {
  let n = b[from + 1]!, body = from + 2;
  if (n > 0x80) { const size = n & 0x7f; if (size > 3) throw new Error('Too long.'); n = 0; for (let i = 0; i < size; i++) n = n * 256 + b[body++]!; }
  if (!(body + n <= b.length)) throw new Error('Cut short.');
  return { tag: b[from]!, from, body, end: body + n };
}
const inside = (b: Uint8Array, p: Part): Part[] => { const all: Part[] = []; for (let at = p.body; at < p.end;) { const x = part(b, at); if (x.end > p.end) throw new Error('Malformed.'); all.push(x); at = x.end; } return all; };
const text = (b: Uint8Array, p: Part) => new TextDecoder().decode(b.subarray(p.body, p.end));
/** UTCTime or GeneralizedTime, always in UTC. */
const time = (b: Uint8Array, p: Part) => { const t = text(b, p), y = p.tag === 0x17 ? `20${t.slice(0, 2)}` : t.slice(0, 4), r = t.slice(p.tag === 0x17 ? 2 : 4); return Date.parse(`${y}-${r.slice(0, 2)}-${r.slice(2, 4)}T${r.slice(4, 6)}:${r.slice(6, 8)}:${r.slice(8, 10)}Z`); };
/** Object identifier 2.5.4.3. */
const isCommonName = (b: Uint8Array, p: Part) => [...b.subarray(p.body, p.end)].join() === '85,4,3';

/** True if NVIDIA's authority signed a certificate, valid now, for exactly this key. */
export async function vouched(k: VendorKey, now = Date.now(), authority = AUTHORITY): Promise<boolean> {
  try {
    if (k.kty !== EC || k.crv !== P384 || !k.x5c?.[0]) return false;
    const c = bytes(k.x5c[0]), [signed, , signature] = inside(c, part(c, 0)) as [Part, Part, Part];
    const fields = inside(c, signed), [, , , valid, subject, key] = (fields[0]!.tag === 0xa0 ? fields.slice(1) : fields) as [Part, Part, Part, Part, Part, Part];
    const [start, end] = inside(c, valid).map((p) => time(c, p)) as [number, number];
    if (!(start - LEEWAY <= now && now <= end)) return false;
    const names = inside(c, subject).flatMap((set) => inside(c, set)).map((x) => inside(c, x)).filter(([id]) => isCommonName(c, id!)).map(([, v]) => text(c, v!));
    if (names.length !== 1 || !names[0]!.startsWith(NAME)) return false;
    const point = inside(c, key)[1]!, x = bytes(k.x), y = bytes(k.y), raw = c.subarray(point.body + 1, point.end); // after the count of unused bits
    if (x.length !== 48 || y.length !== 48 || raw.length !== 97 || raw[0] !== 4 || ![...x, ...y].every((v, i) => v === raw[i + 1])) return false;
    const by = await crypto.subtle.importKey('spki', bytes(authority), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', by, c.slice(signature.body + 1, signature.end), c.slice(signed.from, signed.end));
  } catch { return false; }
}
