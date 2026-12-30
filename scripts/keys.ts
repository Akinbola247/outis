// Creates the four service keys once, in .env (gitignored). Never overwrites a key.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Hex } from 'viem';
const path = new URL('../.env', import.meta.url);
const read = () => (existsSync(path) ? readFileSync(path, 'utf8') : '');
for (const k of ['OPERATOR_KEY', 'NOTE_SIGNING_KEY', 'POSTMAN_KEY', 'RELAYER_KEY']) {
  if (!new RegExp(`^${k}=`, 'm').test(read())) appendFileSync(path, `${k}=${generatePrivateKey()}\n`, { mode: 0o600 });
}
const get = (k: string) => read().match(new RegExp(`^${k}=(.*)$`, 'm'))![1] as Hex;
console.log(`Send BNB to the operator: ${privateKeyToAccount(get('OPERATOR_KEY')).address}`);
console.log(`It pays the approval service (${privateKeyToAccount(get('POSTMAN_KEY')).address}) and relayer (${privateKeyToAccount(get('RELAYER_KEY')).address}) itself.`);
