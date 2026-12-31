# How Outis works

```
 Wallet (browser)                              Gateway                        NEAR AI
 ┌───────────────────┐   Nym mixnet   ┌──────────────────────┐   HTTPS   ┌──────────────────┐
 │ notes, proofs,    │ ─────────────▶ │ checks the proof,    │ ────────▶ │ attested machine │
 │ encryption, bill  │ ◀───────────── │ forwards ciphertext, │ ◀──────── │ decrypts, answers│
 └─────────┬─────────┘                │ signs the refund     │           │ and signs        │
           │ Nym mixnet               └──────────┬───────────┘           └──────────────────┘
           ▼                                     ▼
 ┌─────────────────────────────── BNB Smart Chain ───────────────────────────────┐
 │ Privacy Pools ──▶ OutisFunder (swap) ──▶ OutisVault (deposits, exits, disputes)│
 └───────────────────────────────────────────────────────────────────────────────┘
```

## Balances are notes

A note is a Pedersen commitment on the BabyJubjub curve:

```
C = balance·G + deposit·L + nk·K + r·H
```

The operator signs `C` without learning what is in it. To spend, the wallet proves in zero knowledge that it holds a signed note with enough in it, reveals the note's nullifier `Poseidon(nk)`, and supplies a new commitment worth `balance − hold`. The nullifier stops a second spend. Nothing links it to the signed note.

`hold` is the most a call to that model can cost, a few cents. Everyone using a model holds the same amount, so it identifies nobody. The gateway keeps it small by limiting the size of a request and cutting calls off after 75 seconds. A changed client that still runs over the hold is charged it and gets no answer.

**The refund needs no second proof.** Commitments add up, so the operator turns the new note into one worth `refund` more by adding `refund·G`, then signs the result. The wallet knows the refund and can open the new note.

| Circuit | Proves | Constraints |
|---|---|---|
| issue | The first note holds exactly what was deposited | 1,948 |
| spend | A signed note covers the hold, and the next note holds the rest | 8,577 |
| split | A signed note equals the sum of two new ones | 10,525 |
| exit | The holder also has the deposit's owner secret | 6,856 |

Every signature covers a hash of the chain ID and the vault address, so notes cannot be replayed elsewhere.

## Allowances

A split gives the child note its own seed. The link carries that seed, so its holder can spend. The parent created the seed and can therefore follow the child's nullifiers and see totals. It never sees questions. Taking an Allowance back moves the balance to a seed its holder never had. Only the original depositor has the owner secret, so an Allowance cannot be withdrawn.

## Walking away

`startExit` reveals the deposit, the balance and the nullifier, and opens a window. If that note was already spent, the operator shows the spend proof in the window and the exit is cancelled. Otherwise anyone can call `finishExit`, and the money goes to the address in the proof.

A cancelled exit also records the next note onchain. If the operator had withheld that note's signature, the owner can now exit from it without one. Withholding a refund therefore gains the operator nothing.

## One question

1. The wallet checks the attestation of the model's machines and encrypts the question to them. The check needs records from Intel, AMD and NVIDIA. The gateway collects them and sends them with the report, because fetching each through the mixnet would take minutes. They are signed by those companies, and the wallet checks the signatures, so the gateway cannot fake one. NVIDIA changes its signing keys every few hours, so the gateway sends the current key as well, with NVIDIA's certificate for it. The wallet checks that certificate against one NVIDIA authority that ships with the app. If any is missing, the wallet asks the company itself.
2. It proves the payment and sends both through Nym to `/v1/call`.
3. The gateway verifies the proof, stores the nullifier and forwards the ciphertext.
4. NEAR AI reports token counts. The gateway charges for those and signs the refund.
5. The wallet decrypts the answer, checks the machine's signature over it, recomputes the price from the public price list, and refuses the receipt if anything is off.

If the connection drops, the wallet sends the same payment again and gets the stored answer. If the model fails, the refund is the full hold. Secrets come from a seed, so a wallet that missed an answer recovers its balance with `/v1/recover`.

## Two mixnet connections

A server behind the mixnet can't see an address, but it can see which exit a request used. Everything that leaves through one exit in one visit looks like one person. So the wallet keeps two connections, each with its own Nym client and its own exit:

- **Questions**, with their payment proofs, and everything needed to check the hardware.
- **Whatever could name someone**: signing in, backups, card and ZEC orders, claiming a deposit, BNB Chain and Privacy Pools. It opens the first time it is needed.

[apps/web/src/net.ts](../apps/web/src/net.ts) decides which one a request takes. An open connection carries cover traffic all the time, about 100 KB a second in our measurements, so it closes when nobody uses it: after one minute for money, and after five for questions if nobody is at the page. Typing brings it back. After three lost requests in a row a connection is replaced, through another exit. If the mixnet can't be reached, nothing is sent.

## Asking somebody else to pay

Privacy Pools v2 can move money between two people inside the pool. Outis uses that for payment links:

1. The asker's wallet makes a one-time request with the SDK and puts it in a link with an amount. The link holds no address.
2. The payer's wallet puts BNB into the pool, waits for approval, and then pays the request inside the pool, through the relayer. The transaction shows no payer, no recipient and no amount.
3. The asker's wallet finds the new note, withdraws it to a fresh address through the relayer, and funds a Purse. The first withdrawal also registers the wallet's keys with the pool, so the asker never needs BNB for fees.

A firm can fund a person this way without the chain showing that it did.

## Credit: starting in seconds

An onchain deposit takes minutes, so there are two ways to start without one. Both give a normal signed note with deposit id 1, which is not a real deposit: the note spends like any other, but the contract will not pay it out. That also keeps a stolen card from becoming crypto.

**Free credit.** The wallet makes a note and asks Google to sign in the person, with a hash of that note as the nonce. The gateway checks Google's signature, that the token was made for this note, and that the account had no credit before. Then it signs the note. The account is stored as a keyed hash. Google's page opens in its own window, so no Google code runs in the wallet and the mixnet connection stays up.

**Cards.** The wallet prepares a note and gets a Stripe Checkout page for it. The gateway signs the note once Stripe says it is paid. The card number never reaches Outis.

In both cases the gateway knows which note it signed first. It cannot recognise it later, because spending reveals only a nullifier.

**Backup.** The wallet can store its secrets with the Google account, encrypted in the browser with AES-256-GCM. The key comes from a passkey (the WebAuthn PRF extension), or from a passphrase on devices whose passkeys can't do that (PBKDF2, 600,000 rounds). It is worked out once and kept with the wallet, so later backups need no touch and no sign-in: signing in also registers the hash of a random secret, and whoever knows the secret may replace that account's backup. A new backup has to name the one it replaces. If another device has saved in the meantime, the wallet gets that backup instead, merges it and tries again. Signing in on another device gets the ciphertext back. Logging out removes the wallet but leaves the backup key in that browser, so signing in there again restores the balance without a question. The key opens nothing by itself, because the ciphertext is only handed out after a sign-in with the same Google account. Ticking “Shared computer?” removes the key as well.

## Shielded ZEC

The wallet prepares its deposit as usual, but with the gateway as sender, and gets an order: an amount, a unified address and a memo. The gateway watches with a viewing key. After enough confirmations it makes the deposit from its own dollars. The deposit carries the customer's owner hash, so only the customer can withdraw it. The gateway also sends a little BNB for that withdrawal.

- A payment whose memos name two orders is credited to neither, because the wallet reports one total per transaction.
- Short or late payments count at the current price, and a top-up completes them.
- The price is the middle of at least three exchanges that agree within 2%.

## What came before

The payment design follows [ZK API Usage Credits: LLMs and Beyond](https://ethresear.ch/t/zk-api-usage-credits-llms-and-beyond/24104) by Davide Crapis and Vitalik Buterin, from February 2026: deposit once, prove in zero knowledge that you can pay for a call, and get back what it did not cost. In October 2026 the Ethereum Foundation and the Open Anonymity Project launched [zkAPI](https://theblock.co/news/defi/2026-10-01-ethereum-foundation-launches-zkapi-417504), which puts that idea on Ethereum mainnet. Outis was written separately and shares no code with it. We did not invent paying for AI with a proof. What differs:

| | zkAPI | Outis |
|---|---|---|
| Paying | A proof gets a short-lived key with a spending limit, or pays through a relay | A proof for every question. No key ties two questions together |
| Who can read the question | The AI provider | Only attested hardware. It is encrypted before it leaves the browser. That limits us to open models |
| Network address | Seen by the provider. The Foundation suggests Tor to those who need more | The Nym mixnet, always, with separate connections for questions and money |
| Sharing a budget | We found nothing about it | Allowances: a link with a hard limit, for a person or an agent |
| Where money comes from | A deposit on Ethereum | Privacy Pools or shielded ZEC, settled on BNB Chain, or a card |
| Leftover money | Can be withdrawn onchain without the operator | The same |

zkAPI has what Outis lacks: strong closed models, a mainnet deployment and a larger team behind it. The zkAPI column is our reading of public descriptions from December 2026.

[NEAR AI](https://near.ai) runs the attested models Outis uses, and anyone can buy from it directly. It then knows the account and the payment. Outis removes those two.

## What the gateway keeps

One row per spent note: its nullifier, the proof, the next commitment and the day. It is the evidence for cancelling a dishonest exit. Encrypted answers are kept for up to two days so that a retry works. It stores no times and no addresses. A ZEC order also records which deposit it paid for. For credit it keeps a keyed hash of the Google account with the note that got the free credit, card orders with their notes, and encrypted backups.
