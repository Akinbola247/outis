# Where the wallet's traffic goes

Measured on 2026-12-31 by `pnpm nym:report`, using the production build in Chrome. Run it again to check these numbers yourself.

## Every outgoing flow

| Flow | Host | Route | Why |
|---|---|---|---|
| Questions with their payment proofs, Allowances, free credit without a sign-in | the Outis gateway | Mixnet, **connection 1** | This is what you ask. |
| Signing in, backups, claiming a deposit, card and ZEC orders | the Outis gateway | Mixnet, **connection 2** | This is what could name you. |
| Reading BNB Chain and sending transactions | `bsc-testnet-rpc.publicnode.com` | Mixnet, connection 2 | An RPC server would otherwise tie your address to your wallet. |
| Privacy Pools approval and relayer | the Outis gateway (test pool) | Mixnet, connection 2 | It would otherwise tie the deposit to the withdrawal. |
| Hardware certificates | `api.trustedservices.intel.com`, `certificates.trustedservices.intel.com`, NVIDIA's attestation service | Mixnet, connection 1 | Asking for them shows that you use private AI. |
| The app itself: page, scripts, fonts, circuit files | the web host | **Direct** | A page cannot load itself through a mixnet it has not started yet. The files are public and the same for everyone. The host learns that an address opened Outis, not what it did there. |
| Signing in with Google, paying on Stripe's page | `accounts.google.com`, `checkout.stripe.com` | **Direct** | Optional. Each opens in its own window, like any website, and only if you choose it. None of their code runs inside the app. |
| Paying from a browser wallet | the wallet extension's own servers | **Direct** | Optional. An extension keeps its own connection, which no page can change. |
| The address check on the Privacy page | the Outis gateway, `/v1/seen` | Both mixnet connections, and once **Direct** | Only when you press Compare. It shows the address we would see without the mixnet, so one request has to go without it. |
| Nym's directory | `validator.nymtech.net` | **Direct** | The client needs the list of mix nodes before it can connect. Every Nym user makes the same request. |
| Exits that work | the web host, `/nym/exits.json` | **Direct** | Our server keeps testing exits, so nobody waits for a dead one. It is a public file, the same for everyone. Entry and mix nodes still come from Nym's directory, and your address stops at the entry. |
| Nym entry gateway | one public Nym node, over `wss:` | **Direct** | This is the way into the mixnet. It sees your address and encrypted packets, never the destination. |

## Two connections, two exits

A server cannot see your address, but it can see which exit a request came from. If your sign-in and your questions left through the same exit in the same minute, that server could guess they belong together. So the wallet opens a second mixnet connection for anything that could name you, with its own client identity and an exit the first one does not use. It opens only when it is needed. Each connection reconnects through a new exit if its own stops answering.

Questions asked in one visit still share an exit, so they can look related to each other. They can't be tied to a name.

The gateway makes its own direct calls to BNB Chain, NEAR AI, a Zcash server and price feeds. They carry no user address, because the gateway never receives one.

## The address a server sees

An echo service (`api.ipify.org`) and our own server were asked which address they saw. Most of the first row is hidden because it is a home address, and half of the others.

| Asked | Address seen |
|---|---|
| The echo service, asked directly | `98.•.•.•` |
| The echo service, asked through the app | `77.90.•.•` |
| Our server, on the connection for questions | `77.90.•.•` |
| Our server, on the connection for sign-in and money | `45.137.•.•` |

**No server saw the real address.** Questions and sign-ins left through different exits.

## Trying to get around the mixnet

The app replaces `fetch` and removes the other ways out. The page's Content Security Policy then blocks the same things again in the browser itself, so a library that finds another way still gets nowhere. If the mixnet is down, requests fail. They never fall back to a direct connection.

| Attempt from inside the page | Result |
|---|---|
| XMLHttpRequest | Blocked |
| WebRTC | Blocked |
| EventSource | Blocked |
| WebSocket | Blocked |
| WebTransport | Blocked |
| sendBeacon | Blocked |
| A clean fetch from an iframe | Blocked |
| An external image | Blocked |

Direct HTTP hosts Chrome saw during the whole run, apart from the app's own: `validator.nymtech.net`.

**One gap is left, on purpose.** The policy has to allow `wss:` to any host, because that is how the Nym client reaches its entry node. The app removes `WebSocket` from the page, but code that takes a clean copy from an empty frame can still open one. We tried, and it worked. We could close this by allowing only entry nodes we picked, but we already suggest the exits, and nobody should pick both ends of your route. So the defence is that no hostile code gets in: the app loads no scripts from other companies, and the policy refuses any that are added.

## Latency

The mixnet took 87.6 s to connect, once per visit. The second connection took 24.5 s, in the background. Each request was then made 5 times. The first one to a host is slower because it looks up the name and opens a connection through the mixnet. The Outis gateway is already warm, because the app uses it to test the tunnel while connecting.

| Flow | First request | Later requests (median) | Direct (median) |
|---|---|---|---|
| BNB Chain (`bsc-testnet-rpc.publicnode.com`) | 40.2 s | 1.0 s | 0.36 s |
| Hardware proof (Intel) (`api.trustedservices.intel.com`) | 23.3 s | 2.5 s | 0.21 s |
| Privacy Pools approval (`api-v2.0xbow.io`) | 41.0 s | 6.9 s | 1.21 s |
| Outis gateway (`outis-testnet.fly.dev`) | 10.1 s | 3.0 s | 0.60 s |
