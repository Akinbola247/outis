// The whole product on one computer: no keys, no BNB, nothing sent to a real chain. Usage: pnpm try
// It runs on a private copy of BSC testnet with its own contracts, and opens the app on http://localhost:8787.
// Left out, because they need the internet to reach this computer or a long build: the mixnet, Privacy Pools and ZEC.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { isAddress, parseEther, toHex } from 'viem';
import { nearProvider, testProvider } from '../apps/gateway/src/providers.ts';
import { startGateway } from '../apps/gateway/src/server.ts';
import { connect, load, networks, type Deployment } from './lib/networks.ts';

const root = new URL('../', import.meta.url), n = networks.local!, PORT = Number(process.env.PORT ?? 8787), HOME = `http://localhost:${PORT}`, web = new URL('build/try/', root).pathname;
// Fresh keys every time, so that nothing in .env is used, apart from the key for real answers.
const operator = generatePrivateKey(), notes = generatePrivateKey(), env = { ...process.env, OPERATOR_KEY: operator, NOTE_SIGNING_KEY: notes, NO_POOL: '1', TEST_LIQUIDITY_BNB: '150', VITE_DIRECT: '1' };
const running: ChildProcess[] = [], stop = (code: number): never => { for (const p of running) p.kill('SIGKILL'); process.exit(code); };
const fail = (why: string) => { console.error(`\n${why}`); stop(1); };
const run = (what: string, ...cmd: string[]) => { console.log(`${what}…`); const r = spawnSync(cmd[0]!, cmd.slice(1), { cwd: root, env, encoding: 'utf8' }); if (r.status) fail(`${what} failed.\n${r.stdout}${r.stderr}`); };
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => stop(0));

if (spawnSync('anvil', ['--version']).error) fail('This needs Foundry. Install it from https://getfoundry.sh, open a new terminal and try again.');
const { pub } = connect(n, operator), rpc = (method: string, ...params: unknown[]) => pub.request({ method, params } as never);
if (await fetch(HOME).catch(() => null)) fail(`Something already runs on port ${PORT}. Choose another one: PORT=8790 pnpm try`);
if (await fetch(n.rpcUrl).catch(() => null)) fail('Something already runs on port 18645. Stop it first: it may be an earlier copy.');

run('Building the contracts', 'forge', 'build', '--root', 'contracts', '--skip', 'test', '--skip', 'script');
console.log('Copying BSC testnet…');
// From the server that keeps old state. With the others, the copy stops working after an hour or two.
running.push(spawn('anvil', ['--port', new URL(n.rpcUrl).port, '--silent', '--fork-url', process.env.RPC_URL ?? networks['bsc-testnet']!.historyRpcUrl!, '--chain-id', '97', '--block-time', '1'], { stdio: 'ignore' }));
for (let i = 0; !(await rpc('eth_chainId').catch(() => null)); i++) { if (i > 120) fail('The copy of testnet did not start. Is the internet working?'); await new Promise((r) => setTimeout(r, 250)); }
await rpc('anvil_setBalance', privateKeyToAccount(operator).address, toHex(parseEther('1000')));
run('Deploying Outis to the copy', 'pnpm', 'deploy:outis', 'local');
run('Writing the app’s settings', 'pnpm', 'web:config', 'local', HOME);
run('Building the app', 'pnpm', '--filter', '@outis/web', 'exec', 'vite', 'build', '--outDir', web, '--emptyOutDir', '--logLevel', 'error');

const d = load<Deployment>('local')!, near = process.env.NEARAI_API_KEY;
await startGateway({
  port: PORT, host: '127.0.0.1', database: ':memory:', rpcUrl: n.rpcUrl, chainId: 97, vault: d.vault, funder: d.funder, fromBlock: BigInt(d.fromBlock), operatorKey: operator, noteSigningKey: notes,
  provider: near ? nearProvider(near, (process.env.OUTIS_MODELS ?? 'z-ai/glm-5.3-flash').split(','), 1000) : testProvider(operator), scanMs: 1000, logRange: 1000n, zcash: null, web, log: () => {},
  credit: { free: 250_000n, freePerDay: 100, open: true, google: null, stripe: null },
});
console.log(`
Outis is running:  ${HOME}

${near ? 'Answers come from a real model, paid with your NEARAI_API_KEY.' : 'Answers come from a test model that makes them up. For real ones, set NEARAI_API_KEY.'}
This copy connects directly, because the mixnet cannot reach your computer. The app says "Not private", and means it.

To pay, choose "BNB from your wallet" and paste the address it shows here. It gets 1 test BNB.
To withdraw, click your balance, then "Walk away". The contract makes you wait ten minutes, here too.
Ctrl+C stops everything.
`);
createInterface({ input: process.stdin }).on('line', async (line) => {
  const x = line.trim();
  try {
    if (isAddress(x, { strict: false })) { await rpc('anvil_setBalance', x, toHex(await pub.getBalance({ address: x }) + parseEther('1'))); console.log('Sent 1 test BNB.'); }
    else if (x) console.log('Paste an address to send it 1 test BNB.');
  } catch (e) { console.log(`That did not work: ${e instanceof Error ? e.message.split('\n')[0] : e}`); }
});
