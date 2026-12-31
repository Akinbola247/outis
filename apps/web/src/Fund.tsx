import { useEffect, useRef, useState } from 'react';
import type { GatewayInfo } from '@outis/core';
import { renderSVG } from 'uqr';
import { formatEther } from 'viem';
import type { CardJob } from './credits.ts';
import { short, usd, zec, zecLink, type Engine, type Funding, type Via } from './engine.ts';
import type { PoolRequest } from '@outis/pool';
import { left, PLAN, STEPS } from './Progress.tsx';
import { clock, Copy, duration, Failed, Tx, useAction, useNow } from './ui.tsx';

export type Way = 'card' | Exclude<Via, 'pay'>;
const U = 1_000_000n;
export function Fund({ engine, connecting, zcash, first, close }: { engine: Engine; /** To the mixnet, for payments. */ connecting: boolean; zcash: GatewayInfo['zcash']; first?: Way; close: () => void }) {
  const f = engine.state.funding, { pool } = engine.config, card = engine.credits.offer.card, was = useRef(false);
  const [amount, setAmount] = useState(10n * U), [way, setWay] = useState<Way>(first ?? (card ? 'card' : pool ? 'pool' : 'straight')), [showCard, setShowCard] = useState(!f);
  useEffect(() => { if (f) was.current = true; else if (was.current) close(); }, [f]);
  if (f && !showCard) return <>{connecting && <p className="note">Connecting to the mixnet first. Volunteers run it, so this can take a few minutes.</p>}<FundProgress engine={engine} f={f} />{card && <button className="link" onClick={() => { setShowCard(true); setWay('card'); }}>In a hurry? Pay by card meanwhile</button>}</>;
  const option = (v: Way, name: string, time: string, text: string) => <label className="option"><input type="radio" name="route" checked={way === v} onChange={() => { setWay(v); if (amount === U) setAmount(10n * U); }} /><span><b>{name}</b><em>{time}</em><small>{text}</small></span></label>;
  return (
    <>
      {engine.config.practice && pool && !f && way !== 'card' && <div className="practice"><p><b>Try the private route with our test BNB</b>We send you enough for $1. It goes through Privacy Pools and comes out at a fresh address, with only a zero-knowledge proof between the two. It takes 5 to 10 minutes, in the background.</p>
        <button className="primary" onClick={() => { setShowCard(false); engine.startFunding(U, 'pool', true); }}>Start a $1 practice run</button></div>}
      <fieldset><legend>{engine.config.practice && !f && way !== 'card' ? 'Or bring your own' : 'Amount'}</legend><div className="choices">{(way === 'asked' && engine.config.practice ? [1n, 10n, 25n, 100n] : [10n, 25n, 100n]).map((n) => <label key={String(n)}><input type="radio" name="amount" checked={amount === n * U} onChange={() => setAmount(n * U)} />${String(n)}</label>)}</div>
        <p className="note">Everyone uses the same {way === 'asked' && engine.config.practice ? 'amounts' : 'three amounts'}, so yours does not stand out.</p></fieldset>
      <fieldset><legend>Pay with</legend>
        {card && option('card', 'Card', 'About 30 seconds', 'You pay on Stripe’s page. We can’t tell which questions a card paid for. This balance can be spent, not withdrawn.')}
        {!f && <>
          {option('straight', 'BNB from your wallet', 'About a minute', 'Anyone can see that you funded Outis, but not what you ask or when. You can withdraw what you don’t use.')}
          {pool && option('pool', 'BNB, privately', pool.official ? 'Up to an hour' : '5 to 10 minutes', 'Goes through Privacy Pools first, so nobody can link the balance to your wallet. It runs in the background.')}
          {pool && option('asked', 'Ask someone else to pay', 'When they do', 'You get a link for an editor, a client or a friend. They pay from inside Privacy Pools and don’t learn who you are. BNB Chain shows no link between you.')}
          {zcash && option('zec', 'Shielded ZEC', zcash === 'main' ? 'About 12 minutes' : 'About 5 minutes', 'Your payment is hidden on Zcash. Outis then makes the deposit, so for a few minutes you are trusting us with it.')}</>}
      </fieldset>
      {way === 'card' ? <PayCard key={String(amount)} engine={engine} amount={amount} close={close} /> : <button className="primary" onClick={() => { setShowCard(false); engine.startFunding(amount, way); }}>Continue</button>}
    </>
  );
}

function PayCard({ engine, amount, close }: { engine: Engine; amount: bigint; close: () => void }) {
  const [job, setJob] = useState<CardJob>(), { error, run } = useAction(short), get = () => void run(async () => setJob(await engine.credits.prepareCard(amount)));
  useEffect(get, []);
  if (error) return <Failed>{error} <button className="link" onClick={get}>Try again</button></Failed>;
  if (!job) return <button className="primary" disabled>Getting the payment page ready…</button>;
  return <><a className="button primary" href={job.url} target="_blank" rel="noreferrer" onClick={() => { engine.credits.opened(job.id); close(); }}>Pay {usd(amount)} by card</a>
    {engine.credits.offer.card === 'test' && <p className="note">Test payment, no real money. Use card 4242 4242 4242 4242, any future date and any code.</p>}</>;
}

function FundProgress({ engine, f }: { engine: Engine; f: Funding }) {
  const need = f.need && BigInt(f.need.wei), steps = PLAN[f.via], at = steps.indexOf(f.step), address = engine.fundingAddress(f.salt), now = useNow(), extension = 'ethereum' in globalThis, { busy, error, run } = useAction(short);
  return (
    <>
      {f.step === 'send' && f.practice && <p>Sending test BNB to a new address in this browser. Nothing for you to do.</p>}
      {f.step === 'send' && !f.practice && <div className="send"><p>{need ? <>Send <b>{formatEther(need)} BNB</b> on {engine.config.chainId === 97 ? 'BSC Testnet' : 'BNB Smart Chain'}. {f.via === 'pay' ? `They get ${usd(f.amount)} to ask with.` : `It becomes ${usd(f.amount)} after network fees.`}</> : 'Getting today’s price through the mixnet…'}</p>
        {need && extension && <button className="primary" disabled={busy} onClick={() => void run(() => engine.payWithWallet())}>{busy ? 'Check your wallet…' : 'Pay from my browser wallet'}</button>}
        {need && <><p className="note">{extension ? 'Or send it yourself to this address:' : 'Send it to this address:'}</p><Copy text={address} /></>}
        <Failed>{error}</Failed>
        {engine.config.faucet && <p className="note">Get free test BNB from the <a href={engine.config.faucet} target="_blank" rel="noreferrer">BNB Chain faucet</a>.</p>}</div>}
      {f.step === 'zec' && <PayZec engine={engine} f={f} />}
      {f.step === 'link' && <PayLink engine={engine} f={f} />}
      <ol className="steps">{steps.map((x, i) => <li key={x} className={i < at ? 'past' : i === at ? 'now' : ''}>{x === 'send' && f.practice ? 'Getting test BNB' : STEPS[x]}{i === at && f.since && <time>{clock(now - f.since)}</time>}</li>)}</ol>
      {f.txs.length > 0 && <ul className="txs">{f.txs.map((t) => <li key={t.hash}><Tx engine={engine} hash={t.hash}>{t.label}</Tx></li>)}</ul>}
      {f.error ? <Failed>{f.error} <button className="link" onClick={() => void engine.runFunding()}>Try again</button></Failed> : f.step !== 'send' && f.step !== 'zec' && f.step !== 'link' && <p className="note">{left(engine, f, now) > 5 ? `Usually about ${duration(left(engine, f, now))} more. ` : ''}You can close this. It carries on, and picks up again if you reload.</p>}
      {(f.step === 'send' || f.step === 'link' || (f.step === 'zec' && !Number(f.order?.received))) && <button onClick={() => engine.cancelFunding()}>Cancel</button>}
    </>
  );
}

function PayLink({ engine, f }: { engine: Engine; f: Funding }) {
  if (!f.request) return <p className="note">Making a link…</p>;
  return <div className="send"><p>Send this link to whoever pays for you. It asks for {usd(f.amount)} and doesn’t say who you are.</p><Copy text={engine.payLink()} />
    {f.request.expiresAt && <p className="note">It works until {new Date(Number(f.request.expiresAt)).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. Money sent to a link you cancel is lost, so only cancel one that nobody has paid. After ten minutes we look for the payment every five.</p>}</div>;
}
/** What someone sees who opens such a link. */
export function PayFor({ engine, amount, request, onPay }: { engine: Engine; amount: string; request: PoolRequest; onPay: () => void }) {
  const late = !!request.expiresAt && Date.now() > Number(request.expiresAt), busy = !!engine.state.funding, pay = (practice: boolean) => { engine.startFunding(BigInt(amount), 'pay', practice, request); onPay(); };
  if (late) return <p>This link has run out. Ask for a new one.</p>;
  return <><p>Somebody asks you to pay for {usd(amount)} of private AI. You pay in BNB, and it reaches them through Privacy Pools.</p>
    <ul><li>They don’t learn who paid.</li><li>You don’t learn who they are.</li><li>BNB Chain shows that you used Privacy Pools, not whom you paid or how much.</li></ul>
    <button className="primary" disabled={busy} onClick={() => pay(false)}>Pay with BNB</button>{engine.config.practice && <button disabled={busy} onClick={() => pay(true)}>Pay with our test BNB</button>}
    {busy && <p className="note">Another payment is still on its way here. Open the link again when it has arrived.</p>}</>;
}

function PayZec({ engine, f }: { engine: Engine; f: Funding }) {
  const { busy, error, run } = useAction(short), o = f.order;
  if (!o) return <p className="note">Getting a price through the mixnet…</p>;
  const missing = BigInt(o.zat) - BigInt(o.received), testnet = engine.config.chainId === 97;
  if (missing <= 0n) return <p>Your ZEC arrived. Waiting for Zcash to confirm it, usually a few minutes.</p>;
  return (
    <div className="send">
      <p>Send <b>{zec(missing)} {testnet ? 'TAZ (testnet ZEC)' : 'ZEC'}</b> from a shielded balance. {o.received === '0' ? `This price holds until ${new Date(o.expires * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : `${zec(BigInt(o.received))} already arrived.`}</p>
      <div className="zec"><div className="qr" role="img" aria-label="Payment code for a Zcash wallet" dangerouslySetInnerHTML={{ __html: renderSVG(zecLink(o), { border: 1, blackColor: '#260B1C', whiteColor: '#ffffff' }) }} />
        <div><p>Scan it with a Zcash wallet. The code fills in the amount and the memo.</p><a className="button" href={zecLink(o)}>Open a wallet here</a><button onClick={() => void run(() => engine.payWithNoir())} disabled={busy}>{busy ? 'Check your wallet…' : 'Pay with Noir Wallet'}</button></div></div>
      <details><summary>Type it in yourself</summary><p className="note">Address</p><Copy text={o.address} /><p className="note">Memo. Without it we cannot tell that the payment is yours.</p><Copy text={o.memo} /></details>
      {testnet && <p className="note">Get free test ZEC from the <a href="https://zecfaucet.com" target="_blank" rel="noreferrer">Zcash faucet</a>, then shield it in your wallet.</p>}
      <Failed>{error}</Failed>
    </div>
  );
}
