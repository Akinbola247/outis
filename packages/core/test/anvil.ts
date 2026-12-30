import { spawn } from 'node:child_process';
import { createPublicClient, createTestClient, createWalletClient, http } from 'viem';
import { foundry } from 'viem/chains';
import { mnemonicToAccount } from 'viem/accounts';

export async function startAnvil(port: number) {
  const proc = spawn('anvil', ['--port', String(port), '--silent'], { stdio: 'ignore' });
  const transport = http(`http://127.0.0.1:${port}`);
  const pub = createPublicClient({ chain: foundry, transport, pollingInterval: 50 });
  for (let i = 0; ; i++) {
    try { await pub.getChainId(); break; } catch { if (i > 100) throw new Error('anvil did not start'); await new Promise((r) => setTimeout(r, 50)); }
  }
  const wallet = (i: number) => createWalletClient({
    chain: foundry, transport, account: mnemonicToAccount('test test test test test test test test test test test junk', { addressIndex: i }),
  });
  const test = createTestClient({ chain: foundry, transport, mode: 'anvil' });
  return { pub, wallet, test, stop: () => proc.kill(), warp: async (s: number) => { await test.increaseTime({ seconds: s }); await test.mine({ blocks: 1 }); } };
}
