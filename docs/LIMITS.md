# What Outis does not do

**It is unaudited.** The contracts, circuits and wallet were built for a hackathon. The final phase of the trusted setup had one contributor. Do not put real savings in it.

**It cannot hide what you write.** If a question names you or your client, the model sees that. It is decrypted inside the hardware, and nowhere else.

**It relies on the hardware.** The guarantee that nobody reads your question comes from Intel, AMD and NVIDIA attestation. Physical attacks on such machines have been published. Outis checks the attestation; it cannot detect a machine whose owner has broken it open.

**We serve the app, so you are trusting the code we serve.** This is the biggest limit. The wallet runs in a web page that comes from our server. A dishonest version of that page could read questions as you type them and spend or withdraw your balance. The proofs and the hardware checks protect you from our gateway, not from a page we changed. The code is in this repository, so you can build it and run your own copy against our gateway. An installable app with signed releases would fix this properly. It does not exist yet.

**Questions in one visit can look related.** They leave the mixnet through the same exit, so our server can guess that they come from one visitor, though not who. Signing in, paying and moving money use a second connection with another exit, so that they can't be matched to questions by address. The size of a question and the time it was asked are visible too, and somebody with a very regular pattern stands out.

**It uses data.** The mixnet hides when you ask by sending cover traffic all the time, about 100 KB a second while connected. The connection closes when you stop using the page. Coming back takes as long as connecting did, usually 15 to 90 seconds.

**It is only as anonymous as its crowd.** With few users, timing gives things away: a deposit and a first question a minute apart probably belong together. Waiting helps, and so does using the standard amounts. The first $10 Purse of the day is not very anonymous.

**Starting fast costs some of that crowd.** If you sign in with Google or pay by card and ask a question a few seconds later, someone watching our server live could guess the two belong together. The server records only the day. To be harder to match, add funds first and ask later.

**We suggest the way out of the mixnet.** Our server lists Nym exits that work, and the wallet tries those first. An exit sees that somebody reached Outis, never who. That is no more than we see ourselves, but you are trusting our list to be honest.

**Google and Stripe know you are a customer.** They learn that you use Outis and when you signed in or paid. They learn nothing about your questions.

**Credit is a promise, not a deposit.** Money from a card and free credit can be spent, but not withdrawn from the contract. If Outis disappears, it is gone. Crypto deposits do not have this problem.

**A backup made with a passphrase is as strong as the passphrase.** We store it encrypted. Someone who stole our database could try passphrases against it. A backup made with a passkey has a random key, so there is nothing to try.

**Coming back is easy for whoever has your Google account and your browser.** After you log out, that browser keeps the key to your backup. Someone who can also sign in with your Google account there gets the balance. Tick “Shared computer?” when you log out, and the key is removed.

**Automatic backups have a time and a size.** We can see that a Google account, stored as a hash, saved something, and roughly when. That could be compared with deposits made at the same time. So the wallet waits a random 15 to 60 seconds before it saves, rounds the size up, and saves only when there is a new balance or Allowance, never when you ask something.

**Logging out deletes this browser's copy.** The app saves the balance first if backups are on, and offers to turn them on if not. A Google backup holds the balance but not the conversations; a backup file holds both. Without either, what was there is gone.

**Splits stay inside a deposit, and exits name it.** Spending does not reveal which deposit paid. Withdrawing does: the contract has to know which deposit to pay from, so everyone sees how much of it was left.

**Shielded ZEC needs brief trust.** Between your ZEC arriving and our deposit on BNB Chain, usually a few minutes, Outis holds your money. The gateway also knows that a certain deposit was paid in ZEC, though not by whom.

**The gateway can stall, but not steal a deposit.** It could refuse to answer or withhold a refund. You can then withdraw through the contract from your last good balance. It cannot take an unspent deposit before the deposit expires.

**Opening the wallet looks up balances together.** If you hold several balances, the wallet asks about them one after another in one visit, so our server could guess that they belong to one wallet.

**A chain server sees deposit and withdrawal.** The wallet reads BNB Chain through the mixnet, but everything about one Privacy Pools run goes over the same connection. Whoever runs that chain server could guess that the two ends belong together. Leaving the money in the pool for a while and coming back later gives you a new exit.

**A payment link is a one-time request.** Whoever pays learns the amount, and you know who you sent the link to. If you cancel while somebody is paying, that payment is lost. The app says so next to the button. Money the payer had left over stays in the pool under the payer's wallet.

**Withdraw before the deposit expires.** Afterwards you can still spend the balance, but not withdraw it.

**Your browser holds the money.** Balances are stored unencrypted in this browser. Clear it without a backup and they are gone. The backup file can spend them, so treat it like cash. So is an Allowance link.

**The testnet pool is ours.** We approve every deposit to it and hardly anyone uses it. It shows the flow; it does not hide you. In a practice run we also send the BNB, so we know where it started.
