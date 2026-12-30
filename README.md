# Outis

**Private AI for teams. Hard budgets for you, no name for the AI provider.**

**Try it: [outis-testnet.fly.dev](https://outis-testnet.fly.dev)**, on BSC testnet. Continue with Google, or start free with no account. The demo runs a labelled test model for now, so its answers are made up. Don't type anything secret.

![The first screen: sign in on the left, and what a chatbot keeps next to what reaches Outis on the right](docs/walkthrough/welcome.png)

Outis (“OO-tis”) is Greek for *nobody*. It is the name Odysseus gave the Cyclops.

Teams that handle other people's secrets, such as law firms, clinics and newsrooms, want AI but cannot hand a provider a log of who asked what. Encrypting the question is not enough: the account, the payment and the network address still name the person asking. Outis removes all three, and lets a team lead set spending limits without seeing anyone's questions.

1. **Start** with free credit in under a minute, or **fund** a Purse by card, with BNB through Privacy Pools, with shielded ZEC, or with BNB directly. The slow private routes run in the background while you ask.
2. **Split** it into Allowances for people or agents. Each one is a link with a hard limit, down to a fraction of a cent.
3. **Ask.** The question is encrypted to attested hardware and travels through the Nym mixnet. A zero-knowledge proof pays for it.
4. **Check.** Your browser verifies the hardware's signature and recomputes the bill. The unused part comes back at once.
5. **Walk away.** The contract pays out what is left of a crypto deposit, to any address, even if Outis disappears.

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

## What it looks like

| | |
|---|---|
| ![A question, its answer and an itemised receipt](docs/walkthrough/answer.png) **Ask.** Every answer comes with a receipt that your browser has checked. | ![The Team page with an Allowance link](docs/walkthrough/team.png) **Share a budget.** The lead sees totals, never questions. |
| ![Ways to add funds, with their usual times](docs/walkthrough/funds.png) **Add funds.** Private routes run in the background. | ![The log out window offers to save the balance first](docs/walkthrough/logout.png) **Log out safely.** The balance lives in your browser, so Outis offers to save it first. |

There is no account behind the Google button. Google confirms that you are one person, for the free credit, and can hold on to a backup that only your passphrase opens. Outis never asks for your name or email address.

## Who learns what

| | Your question | Your address | Who paid |
|---|---|---|---|
| Outis gateway | Encrypted | Nym exit only | Only that a valid balance was used |
| AI provider | Decrypted inside attested hardware only | No | No |
| Team lead | No | No | Total per Allowance |
| Anyone reading BNB Chain | No | No | Deposits and withdrawals, not questions |

What this does not protect against is in [docs/LIMITS.md](docs/LIMITS.md). Please read it before trusting Outis with anything that matters. The contracts are unaudited.
