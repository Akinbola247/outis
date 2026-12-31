import { zstdCompressSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { sha256Hex } from '../src/curve.ts';
import { EvidenceDesk, NVIDIA, NVIDIA_KEYS, PACKED } from '../src/evidence.ts';

const b64 = (s: string) => Buffer.from(s).toString('base64'), gpu = `${NVIDIA}/v3/attest/gpu`, crl = 'https://api.trustedservices.intel.com/x?ca=platform';
const verdict = (kid: string) => JSON.stringify([['JWT', `${Buffer.from(JSON.stringify({ alg: 'ES384', kid })).toString('base64url')}.e30.x`]]);
const serve = (vendors: object[]) => (async (url: string) => { expect(url).toBe('https://g/report?a=1&packed=1'); return new Response(new Uint8Array(zstdCompressSync(JSON.stringify({ report: '{"r":1}', vendors }))), { headers: { 'content-type': PACKED } }); }) as unknown as typeof fetch;

test('answers from what came with the report, and only for the same request', async () => {
  const d = new EvidenceDesk(async () => ({ keys: [{ kid: 'ours' }] }));
  const r = await d.report('https://g/report?a=1', undefined, serve([{ url: crl, headers: { 'sgx-pck-crl-issuer-chain': 'c' }, body: b64('crl') }, { url: gpu, sent: sha256Hex('p'), headers: {}, body: b64(verdict('ours')) }]));
  expect(await r.text()).toBe('{"r":1}');
  for (let i = 0; i < 2; i++) { const a = (await d.vendor(crl, undefined))!; expect([await a.text(), a.headers.get('sgx-pck-crl-issuer-chain')]).toEqual(['crl', 'c']); }
  expect(await (await d.vendor(gpu, 'p'))!.text()).toBe(verdict('ours'));
  expect(await d.vendor(gpu, 'another')).toBeUndefined();
  expect(await (await d.vendor(NVIDIA_KEYS, undefined))!.json()).toEqual({ keys: [{ kid: 'ours' }] });
});

test('the gateway cannot supply the keys that check NVIDIA, or answer for other sites', async () => {
  const d = new EvidenceDesk(async () => ({ keys: [{ kid: 'ours' }] }));
  await d.report('https://g/report?a=1', undefined, serve([{ url: NVIDIA_KEYS, headers: {}, body: b64('{"keys":[{"kid":"evil"}]}') }, { url: 'https://evil.example/', headers: {}, body: b64('x') }, { url: gpu, sent: sha256Hex('p'), headers: {}, body: b64(verdict('evil')) }]));
  expect(await d.vendor(NVIDIA_KEYS, undefined)).toBeUndefined(); // an unknown signer sends the wallet to NVIDIA itself
  expect(await d.vendor('https://evil.example/', undefined)).toBeUndefined();
});
