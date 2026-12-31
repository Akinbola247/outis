# Running the server

One small always-on machine runs everything: the gateway, the web app and, on testnet, our copy of the pool's services. [Dockerfile](../Dockerfile) and [fly.toml](../fly.toml) describe it. Any host that runs a container with a disk and HTTPS will do. These steps use [Fly.io](https://fly.io), where it costs about $9 a month (4 shared CPUs, 1 GB of memory, 1 GB of disk, December 2026 prices).

## First time

```bash
fly apps create your-app                                    # and put the name in fly.toml
pnpm launch bsc-testnet https://your-app.fly.dev            # contracts, then the web app for that address
grep -E '^(OPERATOR_KEY|NOTE_SIGNING_KEY|POSTMAN_KEY|RELAYER_KEY|ZCASH_VIEWING_KEY|ZCASH_BIRTHDAY|NEARAI_API_KEY)=' .env \
  | fly secrets import --stage --app your-app
fly deploy --ha=false                                       # the first build takes a while: it compiles the Zcash wallet
curl https://your-app.fly.dev/v1/health
```

For mainnet, set `OUTIS_NETWORK = "bsc-mainnet"` in `fly.toml`, use a new app with new keys, and leave out `POSTMAN_KEY` and `RELAYER_KEY`. Read [MAINNET.md](MAINNET.md) first.

`data/zcash-owner-*` can spend your ZEC. It never goes on the server, and neither the image nor the commands above include it.

## Sign-in and cards

Both are optional. Each appears in the app as soon as its setting is on the server.

**Continue with Google.** In the [Google Cloud console](https://console.cloud.google.com/auth/clients), create an OAuth client of type *Web application*. Add `https://your-app.fly.dev` as an authorised redirect URI, with no slash at the end. On the *Audience* page, publish the app, or only the test users you list can sign in. There is no secret to copy, and Outis asks for `openid` only, so Google shares no name or email address.

**Cards.** In [Stripe](https://dashboard.stripe.com/apikeys), create a restricted key that can write *Checkout Sessions* and nothing else. Use a test key on testnet; the server refuses a live one there, and refuses a test key on mainnet.

```bash
fly secrets set GOOGLE_CLIENT_ID=... STRIPE_SECRET_KEY=... --app your-app
```

`PUBLIC_URL` in `fly.toml` has to match the address people use. `FREE_CREDIT` and `FREE_CREDITS_PER_DAY` limit what free credit can cost you in a day. Credit given out earlier can still be spent, so neither of them limits your NEAR AI bill. `AI_PER_DAY` does: once answers have cost that many dollars in a day (UTC), the gateway refuses new questions until the next one, without charging for them. The test server stops at $0.20, which is over a thousand short questions.

**Practice runs.** On testnet, `PRACTICE_PER_DAY` lets that many people a day try Privacy Pools with test BNB from the operator, up to 0.006 each. It stops while the operator still has 0.005, which it needs to cancel dishonest exits. Cancelling one costs about 0.00004.

## Mixnet exits

When `PUBLIC_URL` is an `https://` address, the server also tests Nym exits, one every half minute, and gives wallets a list of those that carried a request to it in under 14 seconds. Without the list wallets still connect, but have to find a working exit by trying.

## Rules

- **One machine only.** Each gateway remembers which balances were spent. Two of them would each accept the same balance once. Never run `fly scale count 2`, and stop a local gateway before starting the server on the same vault.
- **Don't leave it off for hours.** Public RPC servers delete old events, some after about six hours. The gateway reads on from where it stopped, so after a longer break it needs an `RPC_URL` that keeps history. The test pool's services find old events by themselves.
- **Keep the disk.** `/app/data` holds the evidence for cancelling dishonest exits, unfinished card orders and people's encrypted backups. It also holds the test pool's events. Fly takes a snapshot every day. If you move to another machine, stop the old gateway first and take `gateway-*.sqlite` with you.
- **Watch it.** Point an uptime monitor at `/v1/health`. `"ok": false` means it has not read BNB Chain for two minutes.

## Changing things

```bash
pnpm launch bsc-testnet https://your-app.fly.dev && fly deploy --ha=false    # new code or a new app build
fly secrets set NEARAI_API_KEY=... --app your-app                            # switches from the test model to real answers. Set AI_PER_DAY first
fly logs --app your-app
fly apps destroy your-app                                                    # stops the cost and deletes the records
```
