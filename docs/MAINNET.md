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
