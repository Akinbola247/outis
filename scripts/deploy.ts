// Deploys Outis: verifiers, vault and the BNB funding contract. Usage: pnpm deploy:outis <network>
import { formatEther, parseAbi, parseEther } from 'viem';
import { NoteSigner, testUsdAbi } from '@outis/core';
import { deployContract, deployVault } from './lib/deploy.ts';
import { connect, env, load, pickNetwork, save, type Deployment } from './lib/networks.ts';

const n = pickNetwork(), { pub, wallet } = connect(n);
if (n.name !== 'local' && load(n.name)) throw new Error(`deployments/${n.name}.json exists. Move it away to deploy again.`);
if ((await pub.getChainId()) !== n.chainId) throw new Error('The RPC is on another chain.');
if (n.chainId === 56 && process.env.I_HAVE_READ_MAINNET_MD !== 'yes') throw new Error('Read docs/MAINNET.md, then set I_HAVE_READ_MAINNET_MD=yes.');
const before = await pub.getBalance({ address: wallet.account.address }), fromBlock = await pub.getBlockNumber();
const token = n.token ?? (await deployContract(pub, wallet, 'TestUSD'));
const signer = new NoteSigner(env('NOTE_SIGNING_KEY')).publicKey;
const { vault, verifiers } = await deployVault(pub, wallet, { token, scale: 10n ** 12n, ...n.limits, operator: wallet.account.address, signer });
const funder = await deployContract(pub, wallet, 'OutisFunder', [vault, n.swapRouter]);

if (!n.token) { // the test dollar needs a market, so the same swap path runs as on mainnet
  const abi = parseAbi(['function addLiquidityETH(address,uint256,uint256,uint256,address,uint256) payable returns (uint256,uint256,uint256)']);
  const send = async (h: Promise<`0x${string}`>) => { const r = await pub.waitForTransactionReceipt({ hash: await h }); if (r.status !== 'success') throw new Error(`Reverted: ${r.transactionHash}`); };
  const usd = 100_000n * 10n ** 18n, bnb = parseEther(process.env.TEST_LIQUIDITY_BNB ?? '0.01');
  await send(wallet.writeContract({ address: token, abi: testUsdAbi, functionName: 'mint', args: [wallet.account.address, usd] }));
  await send(wallet.writeContract({ address: token, abi: testUsdAbi, functionName: 'approve', args: [n.swapRouter, usd] }));
  await send(wallet.writeContract({ address: n.swapRouter, abi, functionName: 'addLiquidityETH', args: [token, usd, 0n, 0n, wallet.account.address, 9_999_999_999n], value: bnb }));
  await send(wallet.writeContract({ address: token, abi: testUsdAbi, functionName: 'mint', args: [wallet.account.address, usd] })); // for deposits the operator makes when someone pays in ZEC
}
save(n.name, { network: n.name, chainId: n.chainId, rpcUrl: n.publicRpcUrl!, explorer: n.explorer, vault, funder, token, testToken: !n.token, verifiers,
  fromBlock: fromBlock.toString(), window: n.limits.window, life: n.limits.life, signer: { x: signer.x.toString(), y: signer.y.toString() } } satisfies Deployment);
console.log(`Vault ${vault}\nFunder ${funder}\nToken ${token}\nCost ${formatEther(before - (await pub.getBalance({ address: wallet.account.address })))} BNB`);
process.exit(0);
