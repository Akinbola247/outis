// Funds an Outis Purse through Privacy Pools v2, using 0xbow's SDK.
// BNB goes into the pool from the company wallet and comes out to a fresh address nobody can link to it. Somebody else can also pay for
// a Purse, with a transfer inside the pool that shows neither of them.
import { AddressSchema, DEFAULT_CIRCUIT_MANIFEST, HTTPClient, NoteStatus, PoolSessionBuilder, RelayerInteractor, ViemRPCInteractor, type CircuitManifest, type PaymentRequest, type PoolSession } from '@0xbow/privacy-pools-v2-sdk';
import { x25519 } from '@noble/curves/ed25519';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { deriveSeed } from '@outis/core';
import { withHistory, type History } from './history.ts';
import { createPublicClient, http, parseAbiItem, toHex, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';

export interface PoolConfig {
  chainId: number; rpcUrl: string; poolAddress: Address; entrypointAddress: Address; keystoreAddress: Address; aspRegistryAddress: Address; relayAddress: Address; relayerAddress: Address;
  fromBlock: string; aspUrl: string; relayerUrl: string; logRange?: number;
  /** False for our own test pool, whose approval service also keeps the pool's events. */ official?: boolean;
}
export * from './history.ts';
export type Circuits = { directory: string } | { urls: string[] };
export const BNB: Address = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
/** The circuits that deposits, transfers and withdrawals need. */
export const POOL_CIRCUITS = ['deposit', 'transact_1x1', 'transact_1x2'] as const;

/** Pool keys come from the Purse seed, so one backup covers both. */
function keysFrom(seed: string) {
  const k = (label: string): Hex => `0x${deriveSeed(seed, 'pool', label)}`;
  const viewingPrivateKey = k('viewing');
  return { privateNullifyingKey: k('nullifying'), privateRevocableKey: k('revocable'), revocableKeyIndex: '0x0' as Hex, viewingPrivateKey,
    viewingPublicKey: `0x${bytesToHex(x25519.getPublicKey(hexToBytes(viewingPrivateKey.slice(2))))}` as Hex };
}
/** The SDK publishes its SHA-256 pins without 0x but only accepts them with it. */
const pinned = () => Object.fromEntries(Object.entries(DEFAULT_CIRCUIT_MANIFEST).map(([n, files]) => [n, Object.fromEntries(
  Object.entries(files as Record<string, string>).map(([k, v]) => [k, k.endsWith('Sha256') && !v.startsWith('0x') ? `0x${v}` : v]))])) as unknown as CircuitManifest;

const RELAYED = parseAbiItem('event Relayed(address indexed asset, address indexed recipient, uint256 recipientAmount, address indexed feeRecipient, uint256 fee, uint256 gasFunding)');

export interface PoolNote { commitment: Hex; value: bigint }
/** What someone who pays for a Purse is given. It names no address, only a hash made for this one payment. */
export type PoolRequest = PaymentRequest;
export class PoolWallet {
  private constructor(private readonly session: PoolSession, private readonly c: PoolConfig, private readonly pub: PublicClient, private readonly relayer: RelayerInteractor) {}
  /** `owner` is the address that deposits. A wallet client is only needed to deposit, never to withdraw. */
  static async open(c: PoolConfig, seed: string, owner: Address, circuits: Circuits, walletClient?: WalletClient, /** From `request`. */ state?: string): Promise<PoolWallet> {
    // Without the deployment block as a floor, the SDK scans logs from block 0 when the approval service has no snapshot.
    const chain = http(c.rpcUrl, { timeout: 120_000, retryCount: 3 });
    const history = async () => { const r = await fetch(`${c.aspUrl}/logs`, { signal: AbortSignal.timeout(120_000) }); if (!r.ok) throw new Error('The pool history is not available.'); return r.json() as Promise<History>; };
    const publicClient = createPublicClient({ transport: c.official === false ? withHistory(chain, history) : chain });
    const rpc = new ViemRPCInteractor({ publicClient, minFromBlock: BigInt(c.fromBlock), chunkSize: BigInt(c.logRange ?? 5000) } as never);
    const httpClientConfig = { timeout: 130_000, retryAttempts: 2 }; // the default gives up after 15 s, less than a first request through the mixnet can take
    const relayers = [{ name: 'relayer', url: c.relayerUrl, address: c.relayerAddress, processorAddress: c.relayAddress, chainId: c.chainId, chainType: 'evm' as const, status: 'active' as const }];
    const session = await PoolSessionBuilder.fromConfig({
      chainId: c.chainId, rpcUrl: c.rpcUrl, ownerAddress: owner, protocolKeys: keysFrom(seed),
      deployment: { poolAddress: c.poolAddress, entrypointAddress: c.entrypointAddress, keystoreAddress: c.keystoreAddress, aspRegistryAddress: c.aspRegistryAddress,
        relaySwapsAddress: '0x0000000000000000000000000000000000000001' }, // required by the SDK, never called: we make no swaps in the pool
      deploymentBlock: toHex(BigInt(c.fromBlock)), aspUrl: c.aspUrl,
      relayers,
      ...('directory' in circuits ? { circuitArtifactsDir: circuits.directory } : { circuitGatewayUrls: circuits.urls, circuitManifest: pinned() }),
      httpClientConfig,
      walletInteractor: walletClient ? { type: 'viem', walletClient } : undefined,
    } as unknown as Parameters<typeof PoolSessionBuilder.fromConfig>[0]).withRpcInteractor(rpc as never).create() as PoolSession;
    if (state) await session.importAccount(JSON.parse(state));
    return new PoolWallet(session, c, publicClient, new RelayerInteractor({ relayers, httpClient: new HTTPClient(httpClientConfig), addressSchema: AddressSchema } as never));
  }
  /** Registers the pool keys if needed, then deposits BNB. */
  async deposit(value: bigint): Promise<Hex> {
    await this.session.registerKeystore();
    const r = await this.session.executeDeposit(await this.session.prepareDeposit({ tokenId: BNB, value: toHex(value) } as never));
    if (!r.status) throw new Error(`The pool deposit failed onchain: ${r.txHash}`);
    return r.txHash as Hex;
  }
  /** Deposits that have been approved and can leave the pool. */
  async ready(): Promise<PoolNote[]> {
    await this.session.discoverNotes({ fromBlock: toHex(BigInt(this.c.fromBlock)) } as never);
    const { notes } = await this.session.exportAccount();
    return notes.filter((n) => n.status === NoteStatus.ACTIVE).map((n) => ({ commitment: n.commitment as Hex, value: BigInt(n.value) }));
  }
  /** Asks somebody else for BNB. Only a wallet opened with this `state` again can find the payment. */
  async request(value: bigint): Promise<{ request: PoolRequest; state: string }> {
    const request = await this.session.generatePaymentRequest({ amount: toHex(value), tokenId: BNB, slots: 1 });
    return { request, state: JSON.stringify(await this.session.exportAccount()) };
  }
  /** Pays a request from inside the pool, through the relayer. The chain shows no payer, no recipient and no amount. */
  async pay(note: PoolNote, request: PoolRequest): Promise<Hex> {
    const option = (await this.session.prepareFulfillPaymentRequest({ paymentRequest: request, inputCommitments: [note.commitment] })).relayOptions[0];
    if (!option) throw new Error('The relayer gave no quote.');
    const r = await this.session.relayTransfer(option);
    if (!r.txReceipt.status || r.spentNullifiersConfirmed === false) throw new Error(`The private payment failed onchain: ${r.txReceipt.txHash}`);
    return r.txReceipt.txHash as Hex;
  }
  /**
   * Pays any address through the relayer. The proof hides which deposit it came from, but not the amount, so ask for a
   * round amount many people use and leave the change in the pool. Without `amount` the whole note is paid out.
   */
  async withdraw(note: PoolNote, to: Address, amount?: bigint): Promise<{ hash: Hex; received: bigint; fee: bigint }> {
    // Whoever was paid by somebody else has never been onchain, and has no BNB for that. The relayer then adds their key as it pays out.
    const known = await this.session.isKeystoreRegistered();
    const quote = async (amount: bigint) => {
      if (!known) {
        const [relayerInfo] = await this.relayer.getRelayers(), quote = await this.relayer.getWithdrawalQuote(relayerInfo!, { asset: BNB, commit: true, recipient: to, extraGas: false, amount: String(amount) } as never), received = BigInt(quote.amountReceived);
        return { option: { inputCommitments: [note.commitment], amount: toHex(amount), tokenId: BNB, recipientAddress: to, selectedQuote: { relayerInfo: relayerInfo!, quote } }, received, fee: BigInt(quote.amountSent) - received };
      }
      const p = await this.session.prepareWithdraw({ inputCommitments: [note.commitment], amount: toHex(amount), tokenId: BNB, recipientAddress: to } as never);
      const option = p.relayerOptions[0];
      if (!option) throw new Error('The relayer gave no quote.');
      const q = option.selectedQuote.quote, received = BigInt(q.amountReceived);
      return { option, received, fee: BigInt(q.amountSent) - received };
    };
    // The fee is charged on top of the amount, so ask for its size first and leave a tenth more for price moves.
    const room = ((await quote(note.value / 2n)).fee * 11n) / 10n;
    if (room * 2n > note.value) throw new Error('This deposit is too small to cover the relayer fee.');
    const { option, received, fee } = await quote(amount !== undefined && amount + room < note.value ? amount : note.value - room);
    const from = await this.pub.getBlockNumber();
    try {
      const deadline = toHex(Math.floor(Date.now() / 1000) + 3600);
      const r = known ? await this.session.relayWithdraw(option as never) : await this.session.registerAndWithdraw({ ...option, deadline, signature: (await this.session.prepareRelayedRegistration({ deadline })).signature! } as never);
      if ('status' in r && r.status === false) throw new Error(`The private withdrawal failed onchain: ${r.txHash}`);
      return { hash: r.txHash as Hex, received, fee };
    } catch (e) { // the answer can get lost after the relayer has already paid, so ask the chain before calling it a failure
      const [paid] = await this.pub.getLogs({ address: this.c.relayAddress, event: RELAYED, args: { recipient: to }, fromBlock: from });
      if (!paid) throw e;
      return { hash: paid.transactionHash, received, fee };
    }
  }
}
