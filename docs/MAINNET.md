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
