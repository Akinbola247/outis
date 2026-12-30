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
