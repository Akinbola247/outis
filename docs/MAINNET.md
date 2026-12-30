# Moving to mainnet

The code is the same on both networks. Only the network name changes.

| | Testnet | Mainnet |
|---|---|---|
| Dollars | Our free test token | USDT |
| Privacy Pools | Our own copy | 0xbow's official deployment |
| Pool approval and relayer | We run them | 0xbow runs them |
| AI | Test model, or NEAR AI with a key | NEAR AI only; it will not start without a key |
| Exit window | 10 minutes | 24 hours |
| Free credit without signing in | Allowed | Refused; it needs a Google account |
| Card payments | Stripe test key | Stripe live key |
| Deposit size | $1 to $1,000 | $5 to $100 |
| Most the vault will hold | $100,000 | $2,000 |
| Deposit lifetime | 30 days | 90 days |

All of these are in [scripts/lib/networks.ts](../scripts/lib/networks.ts).

## Before real money

These are not optional.

1. **Run a trusted setup with several people.** The proving keys in `circuits/keys` had one contributor for the final phase. Whoever ran it could forge proofs if they kept their secret. Hold a phase 2 ceremony, replace the keys, and deploy new verifiers.
2. **Get the contracts and circuits audited.** Until then, keep the $2,000 cap.
3. **Confirm the Privacy Pools addresses with 0xbow.** The approval registry address in `networks.ts` came from a third-party project. The others match what 0xbow's own relayer reports.
4. **Check the terms and the law** where you operate: reselling model access, handling customer funds, and selling prepaid credit by card.
5. **Plan for card disputes.** A disputed card payment is money you lose, because the credit may already be spent. Watch Stripe's dashboard; refunds are made there by hand.

## Steps

```bash
mv .env .env.testnet                    # never reuse testnet keys
pnpm keys                               # new keys; send the operator BNB for gas
echo 'NEARAI_API_KEY=...' >> .env       # an account with credit
echo 'RPC_URL=...' >> .env              # your own RPC; it stays on the server
export I_HAVE_READ_MAINNET_MD=yes
pnpm launch bsc-mainnet https://your-gateway-host
pnpm start bsc-mainnet
```

For shielded ZEC, run `pnpm zec:wallet main`, move `data/zcash-owner-main` off the server, and keep USDT in the operator's address. The gateway deposits that USDT when ZEC arrives, and stops offering ZEC when it runs out. You swap the ZEC back yourself. When Zcash upgrades its network, an outdated wallet can no longer read the chain: the gateway logs "could not read the chain" and pauses new ZEC orders. Raise `TAG` in `scripts/zec/build.sh`, run `pnpm zec:build` and restart; payments made in between are then credited.

Then run the whole product once with your own money:

```bash
pnpm e2e bsc-mainnet pool nym
```

It spends about $10 plus fees, waits out the 24-hour exit window, and gives back what it did not use.

## Keeping it running

- **Stay online.** A dishonest exit can only be cancelled inside its window. If the gateway is down for 24 hours, someone can withdraw money they already spent. Alert on `/v1/health`.
- **Keep BNB in the operator's address.** Cancelling an exit needs gas.
- **Back up `data/gateway-bsc-mainnet-*.sqlite`.** It holds the evidence for cancelling dishonest exits.
- **Changing the operator** takes two transactions: `offerOperator`, then `acceptOperator` from the new address. The note signing key cannot change; that needs a new vault.
- **Revenue** can be collected with an expired deposit, 90 days plus three windows after it was made. NEAR AI is paid from your own credit until then.
