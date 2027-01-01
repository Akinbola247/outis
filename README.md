# Outis

**Ask as nobody. Private AI for questions that would give you away.**

**Try it: [outis-testnet.fly.dev](https://outis-testnet.fly.dev)**, on BSC testnet. Continue with Google, or start free with no account. Answers come from real models in sealed hardware, and your question is encrypted to that hardware before it leaves your browser. This is a test deployment with a small daily budget for answers; when that is used up, it says so.

![The landing page: Ask as nobody, next to a box that shows what a chatbot keeps and what reaches Outis](docs/walkthrough/welcome.png)

Outis (“OO-tis”) is Greek for *nobody*. It is the name Odysseus gave the Cyclops.

Some questions are sensitive because of who asks them. A reporter's questions point to a source. A researcher's point to a study that people may attack. A company's AI agent gives away its next move. Encrypting the question is not enough, because the account, the payment and the network address still name the one asking. Outis removes all three. It also lets a newsroom, a lab or an agent's owner hand out hard budgets without seeing anyone's questions.

1. **Start** with free credit in under a minute, or **fund** a Purse by card, with BNB through Privacy Pools, with shielded ZEC, or with BNB directly. The slow private routes run in the background while you ask.
2. **Split** it into Allowances for people or agents. Each one is a link with a hard limit, down to a fraction of a cent.
3. **Ask.** The question is encrypted to attested hardware and travels through the Nym mixnet. A zero-knowledge proof pays for it.
4. **Check.** Your browser verifies the hardware's signature and recomputes the bill. The unused part comes back at once.
5. **Walk away.** The contract pays out what is left of a crypto deposit, to any address, even if Outis disappears.

## Try it in five minutes

Nothing to install, no wallet and no faucet. The app ticks these off as you go.

1. **Ask.** Press *Ask it as nobody* on the landing page. The first question waits for the mixnet, usually 30 to 90 seconds. All of that happens in the background, and the page just says that it is thinking. The answer comes with a record of what each party saw, taken from the request that was really sent.
2. **Test it.** On *Privacy*, compare the address our server sees with and without the mixnet, then let the page try to leak around it. *Save as a report* keeps the results.
3. **Fund it privately.** *Add funds*, then *Start a $1 practice run*. We supply the test BNB. It goes through Privacy Pools and comes out at a fresh address, in 5 to 10 minutes. Every transaction is linked. Or choose *Ask someone else to pay*, and open the link in a private window to be that someone.
4. **Give an Allowance.** On *Team*, make a link and open it in a private window. You see what it spends, never what it asks.
5. **Walk away.** On *Balance*, withdraw what is left to any address. The contract waits 10 minutes on testnet, so that a cheat can be stopped.

| Track | Where to look |
|---|---|
| Nym | *Privacy* in the app, and [docs/ROUTING.md](docs/ROUTING.md): every flow, the addresses servers saw, the bypass checks and the latency. Questions and money use two separate mixnet connections |
| Shielded ZEC × NoirWallet | *Add funds*, *Shielded ZEC*: a payment code for any Zcash wallet, or NoirWallet's adapter. [deployments/bsc-testnet.zec.json](deployments/bsc-testnet.zec.json) is a full run with real testnet ZEC |
| Privacy Pools v2 | The practice run, and *Ask someone else to pay*: a one-time payment request, paid by a **private transfer inside the pool**, then withdrawn by somebody who never held BNB. Deposit, transfer, first-time key registration and relayed withdrawal all use 0xbow's SDK: [packages/pool](packages/pool/src). [What stays private](#privacy-pools-in-short) |

## Why not just use ChatGPT or Claude?

For most questions, do. Their models are stronger than the open ones Outis can run, and their apps do more. Outis is for the questions you are not allowed to paste there, or would rather not have on file under your name.

| | A chatbot account | Outis |
|---|---|---|
| Who can read the question | The provider, under its policy | Nobody outside the attested machine that answers it |
| What ties it to you | Name, email address, card, network address | Nothing. The payment is a proof and the network is a mixnet |
| How you know | You trust the policy | Your browser checks the hardware's signature on every answer |
| Team budgets | A seat per person, with admin access to usage | A link with a hard limit. The lead sees totals, never questions |
| Agents | An API key that names your company | The same link, which can never spend more than its limit |
| Leftover money | Credit with the provider | Crypto deposits can be withdrawn from the contract without us |

## Privacy Pools, in short

**The problem.** Whoever pays for an AI balance on a public chain ties it to a wallet, and wallets have names. An employer or an editor who pays for someone else ties the two together forever.

**What we use from the v2 SDK.** Key derivation from the wallet's own seed, deposits, approval proofs, one-time payment requests, transfers inside the pool, key registration together with a first withdrawal, relayed withdrawals with a fee quote, and note scanning from saved state.

**What stays private.** Which deposit paid for which Purse. For a payment link, the chain shows neither who paid whom nor how much. **What does not:** that an address put money into the pool, how much, and that some amount later came out to a new address.

## What came before

Paying for AI calls with a zero-knowledge proof is not our idea. Davide Crapis and Vitalik Buterin [described it](https://ethresear.ch/t/zk-api-usage-credits-llms-and-beyond/24104) in February 2026, and in October the Ethereum Foundation and the Open Anonymity Project launched [zkAPI](https://theblock.co/news/defi/2026-10-01-ethereum-foundation-launches-zkapi-417504) on Ethereum. With zkAPI the provider can't tell who paid, but it still reads the question and sees the network address. Outis adds the parts around it: the question is encrypted to attested hardware, everything travels through Nym, the money arrives through Privacy Pools or shielded ZEC, and a balance can be split into budgets for people and agents. It settles on BNB Chain. [The full comparison](docs/ARCHITECTURE.md#what-came-before) also says what zkAPI does better.

## What it looks like

| | |
|---|---|
| ![An answer, and the record of what each party saw](docs/walkthrough/answer.png) **Ask.** Every answer says who saw what, and carries a bill that your browser has checked. | ![The Team page with an Allowance link](docs/walkthrough/team.png) **Share a budget.** The lead sees totals, never questions. |
| ![Ways to add funds, with their usual times](docs/walkthrough/funds.png) **Add funds.** Private routes run in the background. | ![The log out window offers to save the balance first](docs/walkthrough/logout.png) **Log out safely.** The balance lives in your browser, so Outis offers to save it first. |

There is no account behind the Google button. Google confirms that you are one person, for the free credit, and holds the place of a backup that only your passkey opens. You turn that on once, with one touch. After that your balance saves itself, and signing in brings it back. Outis never asks for your name or email address.

## Who learns what

| | Your question | Your address | Who paid |
|---|---|---|---|
| Outis gateway | Encrypted | Nym exit only | Only that a valid balance was used |
| AI provider | Decrypted inside attested hardware only | No | No |
| Team lead | No | No | Total per Allowance |
| Anyone reading BNB Chain | No | No | Deposits and withdrawals, not questions |

What this does not protect against is in [docs/LIMITS.md](docs/LIMITS.md). Please read it before trusting Outis with anything that matters. The contracts are unaudited.

## Proof on testnet

**The live site, start to finish.** On 31 December 2026 `pnpm live` drove the deployed app in two real browsers, with nothing swapped out: Nym, Privacy Pools, BNB Chain and a real model in attested hardware. The balance arrived 6 minutes after one person made the link, and the first answer came 24 seconds later. The record is [deployments/bsc-testnet.live.json](deployments/bsc-testnet.live.json).

| Step | Evidence |
|---|---|
| One person makes a payment link for $1 | It holds no address and no name |
| Another person puts BNB into Privacy Pools | [0x27d414e1…](https://testnet.bscscan.com/tx/0x27d414e15bbe2b464d0d8211b53f88006686421eafaad1270937faa9fa0fd294) |
| They pay the link inside the pool | A relayed transfer that shows no payer, recipient or amount |
| The money comes out at a fresh address, for somebody who never held BNB | [0xbb1068e0…](https://testnet.bscscan.com/tx/0xbb1068e039a1cef33d9c83a5a2bd97b6f301c19efd3973335b67112f54268439) |
| It becomes a balance in the vault | [0x13682b90…](https://testnet.bscscan.com/tx/0x13682b901f2f945fbd65a6bee8c43133e79a2013402654740fb31a679b72cd25) |
| They ask a real model, and their browser checks the hardware's signature | $0.000065. The question never touches the chain |
| Our server sees three different addresses: direct, asking, paying | `2605…`, `91.226.•.•`, `185.100.•.•`. All eight ways around the mixnet were blocked |
| They withdraw the rest, and the contract pays exactly $0.999935 | [0xd990b97c…](https://testnet.bscscan.com/tx/0xd990b97cd5fc5862ec4b1d0830bf7e216c2e4fc5aa5cc29e7e079b396ec09397), [0x14b3bbe5…](https://testnet.bscscan.com/tx/0x14b3bbe527d1638dfdfd26bc068c09abe081bfce334db8db341aaf3c0ed35ff7) |

The last step needed the page to be opened again, because its mixnet connection had died during the 10-minute wait. The app now closes a connection nobody uses, and opens a new one when it is needed.

**The attempt to cheat, and the ZEC route.** These were made by the other test scripts below. Every step is in [deployments/](deployments).

| Step | Transaction |
|---|---|
| BNB into Privacy Pools | [0xfe691a30…](https://testnet.bscscan.com/tx/0xfe691a30943866f3810bbdb5dbf07a4443e7c4653c9f71fe79037a855f22d3a3) |
| Out again to a fresh address, through the relayer | [0x15ce08de…](https://testnet.bscscan.com/tx/0x15ce08def4721428e74684f08c8d9936794fa9938d90a9313b21e4a99d94414e) |
| $10 into the vault | [0xc7b682b4…](https://testnet.bscscan.com/tx/0xc7b682b4c595fc8c5b1c32edd2912d173fb08c711872e576467942ec987644b0) |
| Someone tries to withdraw money they already spent | [0xf082f58e…](https://testnet.bscscan.com/tx/0xf082f58e1c48640cb966feac7758ea518b15a551c7b9ae469ddc629c4c30aeed) |
| The gateway proves it and cancels the withdrawal | [0xf9042035…](https://testnet.bscscan.com/tx/0xf90420354c5535d61e70f8c46a0a9df3548d9a801279d899ddf860fa7151f110) |
| The honest remainder is paid out | [0x93f03ea2…](https://testnet.bscscan.com/tx/0x93f03ea2ba21d0cc18bf8f609f4f5a3b5bff182a2c4c42b524d047c1164f6de6) |
| $10 paid in shielded testnet ZEC (`6bab939b…3028bb7` on Zcash), deposited on BNB Chain | [0xd5cb96a2…](https://testnet.bscscan.com/tx/0xd5cb96a29b62bfed2c516c1c2a120b0a8c633bee850940fb09e607b9825f9ac4) |

| Contract on BSC testnet | Address |
|---|---|
| OutisVault | [0xf529ecc6aad5093c190b3520d0b1947601126fe2](https://testnet.bscscan.com/address/0xf529ecc6aad5093c190b3520d0b1947601126fe2), [verified source](https://repo.sourcify.dev/97/0xf529ecc6aad5093c190b3520d0b1947601126fe2) |
| OutisFunder | [0x94d8d16e2b8622707faf5cac5a7e452231f35f5f](https://testnet.bscscan.com/address/0x94d8d16e2b8622707faf5cac5a7e452231f35f5f), [verified source](https://repo.sourcify.dev/97/0x94d8d16e2b8622707faf5cac5a7e452231f35f5f) |
| Test dollar | [0x8856ba30e7b82dd3f60c315d5c0ce3b9012796d4](https://testnet.bscscan.com/address/0x8856ba30e7b82dd3f60c315d5c0ce3b9012796d4) |
| Privacy Pools v2, our test copy | [0x99a620981658Cb4787D7dB5A907896119d9f2A17](https://testnet.bscscan.com/address/0x99a620981658Cb4787D7dB5A907896119d9f2A17) |

**What is not proven yet:** Google sign-in and card payments pass their tests against stand-ins, but have not been used by real customers. NoirWallet's adapter is built in, but has not been tried with the real wallet. Nothing runs on mainnet.

## Try it

**In the browser:** [outis-testnet.fly.dev](https://outis-testnet.fly.dev). Nothing to install, no account, and the first answers are free. This is the full product, with the mixnet, Privacy Pools and real models.

**On your computer**, with no keys and no BNB. You need Node 22+, pnpm and [Foundry](https://getfoundry.sh), and about 1 GB of disk:

```bash
git clone https://github.com/Akinbola247/outis && cd outis
pnpm install
pnpm try          # http://localhost:8787
```

It copies BSC testnet to your computer, deploys fresh contracts there and opens the app. You can ask, pay, give an Allowance and walk away; to pay, paste the address the app shows into the terminal. Nothing is sent to a real chain. Three things are left out: the mixnet, which cannot reach your computer, Privacy Pools and ZEC. Answers come from a test model unless you set `NEARAI_API_KEY`.

## Run your own

You need Node 22+, pnpm, [Foundry](https://getfoundry.sh) and about 5 GB of disk.

```bash
pnpm install
pnpm keys                                              # prints an address; send it about 0.1 test BNB
pnpm launch bsc-testnet https://your-gateway-host      # deploys everything and builds the app
pnpm start bsc-testnet                                 # gateway and app on port 8787
```

The address has to be public and use HTTPS, because requests arrive from the mixnet. [docs/SERVER.md](docs/SERVER.md) sets up a small always-on server for about $9 a month.

- **Real answers:** set `NEARAI_API_KEY`. Without it, testnet uses a clearly labelled test model.
- **Continue with Google and card payments:** set `GOOGLE_CLIENT_ID` and `STRIPE_SECRET_KEY`. [docs/SERVER.md](docs/SERVER.md#sign-in-and-cards) shows where they come from. `OPEN_CREDIT=1` gives free credit without a sign-in, on testnet only.
- **Shielded ZEC:** `pnpm zec:build && pnpm zec:wallet test`, then restart. The gateway gets a viewing key only, so it can see payments but not spend them.
- **Mainnet:** the same two commands with `bsc-mainnet`. See [docs/MAINNET.md](docs/MAINNET.md).

## Check it

```bash
pnpm typecheck && forge test --root contracts
pnpm --filter @outis/core test && pnpm --filter @outis/pool test
pnpm --filter @outis/gateway test
pnpm e2e:ui                      # clicks through the whole app in Chrome, on a private copy of testnet
pnpm e2e:pay                     # two browsers: one asks, the other pays inside Privacy Pools
pnpm live                        # the deployed app in real browsers: Nym, Privacy Pools, a real model and a withdrawal, about 25 minutes
pnpm e2e bsc-testnet pool nym    # the whole product, live; saves every transaction hash to deployments/
pnpm e2e:zec bsc-testnet         # the same, paid in real shielded testnet ZEC
pnpm nym:rest                    # an unused mixnet connection closes, and typing brings it back
pnpm nym:report                  # measures what leaves the browser; writes docs/ROUTING.md
```

## How it is built

| Part | What it does |
|---|---|
| [contracts/](contracts/src) | `OutisVault` holds deposits and settles exits. `OutisFunder` swaps BNB on the way in. |
| [circuits/](circuits/src) | Four Groth16 circuits: issue, spend, split, exit. |
| [packages/core](packages/core/src) | Notes, proofs, the wallet client and answer checking. |
| [packages/pool](packages/pool/src) | Privacy Pools v2 through 0xbow's SDK, without rescanning the chain on every visit. |
| [apps/gateway](apps/gateway/src) | Checks payments, forwards encrypted questions, disputes dishonest exits, takes cards and ZEC, gives free credit. |
| [apps/web](apps/web/src) | The wallet and chat app. Balances and conversations stay in the browser. |
| [apps/approvals](apps/approvals/src) | Approves deposits in our testnet copy of Privacy Pools, and keeps its events for wallets. |

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the protocol, and [docs/ROUTING.md](docs/ROUTING.md) lists everything that leaves the browser.

## Built on

[Nym](https://nym.com) for the network, [Privacy Pools v2](https://github.com/0xbow-io/privacy-pools-v2-monorepo) by 0xbow and [Zcash](https://z.cash) for funding, [NoirWallet's adapter](https://github.com/NoirWallet/zcash-wallet-adapter) for paying in ZEC, [NEAR AI Cloud](https://near.ai) for attested models, and BNB Smart Chain for settlement.

Outis is [MIT licensed](LICENSE). It uses two GPL-3.0 libraries: circomlib in the circuits and snarkjs for proofs. 0xbow's contracts are licensed for testing only, so they are fetched at build time and never included here. Mainnet uses 0xbow's own deployment.
