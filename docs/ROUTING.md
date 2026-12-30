# Where the wallet's traffic goes

Measured on 2026-12-30 by `pnpm nym:report`, using the production build in Chrome. Run it again to check these numbers yourself.

## Every outgoing flow

| Flow | Host | Route | Why |
|---|---|---|---|
| Questions, payments, Allowances, free credit, card and ZEC orders, backups | the Outis gateway | Mixnet | This is the traffic that would name you. |
| Reading BNB Chain and sending transactions | `bsc-testnet-rpc.publicnode.com` | Mixnet | An RPC server would otherwise tie your address to your wallet. |
| Privacy Pools approval and relayer | the Outis gateway (test pool) | Mixnet | It would otherwise tie the deposit to the withdrawal. |
| Hardware certificates | `api.trustedservices.intel.com`, `certificates.trustedservices.intel.com`, NVIDIA's attestation service | Mixnet | Asking for them shows that you use private AI. |
| The app itself: page, scripts, fonts, circuit files | the web host | **Direct** | A page cannot load itself through a mixnet it has not started yet. The files are public and the same for everyone. The host learns that an address opened Outis, not what it did there. |
| Signing in with Google, paying on Stripe's page | `accounts.google.com`, `checkout.stripe.com` | **Direct** | Optional. Each opens in its own window, like any website, and only if you choose it. None of their code runs inside the app. |
| Paying from a browser wallet | the wallet extension's own servers | **Direct** | Optional. An extension keeps its own connection, which no page can change. |
| The address check on the Privacy page | the Outis gateway, `/v1/seen` | Mixnet, and once **Direct** | Only when you press Compare. It shows the address we would see without the mixnet, so one request has to go without it. |
| Nym's directory | `validator.nymtech.net` | **Direct** | The client needs the list of mix nodes before it can connect. Every Nym user makes the same request. |
| Exits that work | the web host, `/nym/exits.json` | **Direct** | Our server keeps testing exits, so nobody waits for a dead one. It is a public file, the same for everyone. Entry and mix nodes still come from Nym's directory, and your address stops at the entry. |
| Nym entry gateway | one public Nym node, over `wss:` | **Direct** | This is the way into the mixnet. It sees your address and encrypted packets, never the destination. |

The gateway makes its own direct calls to BNB Chain, NEAR AI, a Zcash server and price feeds. They carry no user address, because the gateway never receives one.

## The address a server sees

An echo service (`api.ipify.org`) was asked from this machine and from inside the app. **The two addresses were different.** They are not printed here, because one of them is a home address.

## Trying to get around the mixnet

The app replaces `fetch` and removes the other ways out. The page's Content Security Policy then blocks the same things again in the browser itself, so a library that finds another way still gets nowhere. If the mixnet is down, requests fail. They never fall back to a direct connection.

| Attempt from inside the page | Result |
|---|---|
| XMLHttpRequest | Blocked |
| WebRTC | Blocked |
| EventSource | Blocked |
| sendBeacon | Blocked |
| A clean fetch from an iframe | Blocked |
| An external image | Blocked |

Direct HTTP hosts Chrome saw during the whole run, apart from the app's own: `validator.nymtech.net`.

The policy has to allow `wss:` to any host, because Nym's entry gateways change. Code running inside the page could use that, so the app loads no third-party scripts.

## Latency

The mixnet took 34.9 s to connect, once per visit. Each request was then made 5 times. The first one to a host is slower because it looks up the name and opens a connection through the mixnet. The Outis gateway is already warm, because the app uses it to test the tunnel while connecting.

| Flow | First request | Later requests (median) | Direct (median) |
|---|---|---|---|
| BNB Chain (`bsc-testnet-rpc.publicnode.com`) | 18.2 s | 1.0 s | 0.30 s |
| Hardware proof (Intel) (`api.trustedservices.intel.com`) | 9.9 s | 1.5 s | 0.22 s |
| Privacy Pools approval (`api-v2.0xbow.io`) | 8.3 s | 1.0 s | 0.49 s |
| Outis gateway (`outis-testnet.fly.dev`) | 1.3 s | 0.8 s | 0.16 s |
