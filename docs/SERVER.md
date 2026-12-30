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
