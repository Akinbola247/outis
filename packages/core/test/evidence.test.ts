import { zstdCompressSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { sha256Hex } from '../src/curve.ts';
import { EvidenceDesk, NVIDIA, NVIDIA_KEYS, PACKED } from '../src/evidence.ts';
import { vouched, type VendorKey } from '../src/nvidia.ts';

const b64 = (s: string) => Buffer.from(s).toString('base64'), gpu = `${NVIDIA}/v3/attest/gpu`, crl = 'https://api.trustedservices.intel.com/x?ca=platform';
const verdict = (kid: string) => JSON.stringify([['JWT', `${Buffer.from(JSON.stringify({ alg: 'ES384', kid })).toString('base64url')}.e30.x`]]);
const serve = (vendors: object[]) => (async (url: string) => { expect(url).toBe('https://g/report?a=1&packed=1'); return new Response(new Uint8Array(zstdCompressSync(JSON.stringify({ report: '{"r":1}', vendors }))), { headers: { 'content-type': PACKED } }); }) as unknown as typeof fetch;

test('answers from what came with the report, and only for the same request', async () => {
  const d = new EvidenceDesk(async (k) => k.kid === 'ours');
  const r = await d.report('https://g/report?a=1', undefined, serve([{ url: crl, headers: { 'sgx-pck-crl-issuer-chain': 'c' }, body: b64('crl') }, { url: gpu, sent: sha256Hex('p'), headers: {}, body: b64(verdict('ours')) }, { url: NVIDIA_KEYS, headers: {}, body: b64('{"keys":[{"kid":"ours","x5c":["c"]}]}') }]));
  expect(await r.text()).toBe('{"r":1}');
  for (let i = 0; i < 2; i++) { const a = (await d.vendor(crl, undefined))!; expect([await a.text(), a.headers.get('sgx-pck-crl-issuer-chain')]).toEqual(['crl', 'c']); }
  expect(await (await d.vendor(gpu, 'p'))!.text()).toBe(verdict('ours'));
  expect(await d.vendor(gpu, 'another')).toBeUndefined();
  expect(await (await d.vendor(NVIDIA_KEYS, undefined))!.json()).toEqual({ keys: [{ kid: 'ours' }] });
});

const [real, other] = JSON.parse(readFileSync(new URL('fixtures/nvidia-keys.json', import.meta.url), 'utf8')) as [VendorKey, VendorKey], then = Date.parse('2026-12-31T12:00:00Z');
test('accepts a key only with a valid certificate from NVIDIA for that very key', async () => {
  expect(await vouched(real, then)).toBe(true);
  expect(await vouched({ ...real, x5c: undefined }, then)).toBe(false);
  expect(await vouched({ ...other, x5c: real.x5c }, then)).toBe(false); // somebody else's certificate
  expect(await vouched({ ...real, x5c: [real.x5c![1]!] }, then)).toBe(false);
  expect(await vouched(real, then + 86_400_000)).toBe(false); // expired
  expect(await vouched(real, then - 86_400_000)).toBe(false);
  const c = Buffer.from(real.x5c![0]!, 'base64');
  for (const at of [30, 200, c.length - 5]) { const bad = Buffer.from(c); bad[at]! ^= 1; expect(await vouched({ ...real, x5c: [bad.toString('base64')] }, then)).toBe(false); }
  // A well-made certificate for the same key and name, signed by somebody who is not NVIDIA.
  const { publicKey } = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  expect(await vouched(real, then, Buffer.from(await crypto.subtle.exportKey('spki', publicKey)).toString('base64'))).toBe(false);
});

test('a key NVIDIA does not vouch for is dropped, and the wallet asks NVIDIA itself', async () => {
  const from: string[] = [], gateway = serve([{ url: NVIDIA_KEYS, headers: {}, body: b64('{"keys":[{"kid":"evil"}]}') }, { url: 'https://evil.example/', headers: {}, body: b64('x') }, { url: gpu, sent: sha256Hex('p'), headers: {}, body: b64(verdict('evil')) }]);
  const d = new EvidenceDesk(), go = (keys: object) => d.report('https://g/report?a=1', undefined, (async (u: string) => { from.push(u); return u === NVIDIA_KEYS ? Response.json(keys) : gateway(u); }) as unknown as typeof fetch);
  await go({ keys: [{ kid: 'theirs' }] });
  expect(from).toEqual(['https://g/report?a=1&packed=1', NVIDIA_KEYS]);
  expect(await d.vendor(NVIDIA_KEYS, undefined)).toBeUndefined(); // nobody knows the signer, so the check fails
  expect(await d.vendor('https://evil.example/', undefined)).toBeUndefined();
});
