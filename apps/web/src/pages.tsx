// The pages beside the conversation: Team, Balance and Privacy.
import { useState, type FormEvent, type ReactNode } from 'react';
import { isAddress } from 'viem';
import { saveFile, SaveWithGoogle } from './Account.tsx';
import { micro, money, short, usd, type Engine } from './engine.ts';
import type { Flow } from './net.ts';
import { Copy, day, duration, Failed, Tx, useAction, useNow } from './ui.tsx';

export const Page = ({ title, lead, children }: { title: string; lead: ReactNode; children: ReactNode }) => <div className="page"><div><h1>{title}</h1><p className="lead">{lead}</p>{children}</div></div>;

/** `hold` is the least that any model sets aside for one question. */
export function Team({ engine, hold }: { engine: Engine; hold?: bigint }) {
  const [name, setName] = useState(''), [amount, setAmount] = useState('5'), [made, setMade] = useState<{ name: string; amount: bigint; link: string }>(), give = useAction(short), take = useAction(short), [taking, setTaking] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void give.run(async () => {
      if (!limit) throw new Error('Enter an amount above zero, with up to six decimals, such as 5, 2.50 or 0.0005.');
      setMade({ name: name.trim(), amount: limit, link: await engine.giveAllowance(name.trim(), limit) });
      setName('');
    });
  };
  const list = engine.state.allowances, limit = micro(amount);
  return (
    <Page title="Team" lead="Give a person or an agent a hard budget. They open a link and start asking, with no account. You see what they spend, never what they ask.">
      <form className="card inline" onSubmit={submit}>
        <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} placeholder="Research team" /></label>
        <label className="field">Limit in dollars<input value={amount} onChange={(e) => setAmount(e.target.value)} required inputMode="decimal" /></label>
        <button className="primary" disabled={give.busy || engine.balance === 0n}>{give.busy ? 'Setting it up…' : 'Give an Allowance'}</button>
        {limit && hold && limit < hold && <p className="note">{money(limit)} is too little to ask with. A question sets aside at least {money(hold)} while it runs, and gets back what it doesn’t use.</p>}
        <Failed>{give.error}</Failed>
        {engine.balance === 0n && <p className="note">Add funds first. An Allowance comes out of your balance.</p>}
      </form>
      {made && <div className="card made"><p>Send this link to <b>{made.name}</b>. Whoever opens it can spend up to {money(made.amount)}. Treat it like cash: share it privately, and only once.</p><Copy text={made.link} /></div>}
      {list.length > 0 && <ul className="allowances">{list.map((a) => <li key={a.id}>
        <div><b>{a.name}</b><span>{a.takenBack ? `Taken back after ${money(a.spent)}` : `${money(a.spent)} of ${money(a.limit)}, ${a.calls} ${a.calls === 1 ? 'question' : 'questions'}`}</span></div>
        <meter min={0} max={Number(a.limit)} value={Number(a.spent)} aria-label={`${a.name} spent`} />
        {!a.takenBack && <div><Copy text={engine.inviteLink(a.id)} label="Copy link" />
          <button className="link" disabled={take.busy} onClick={() => { setTaking(a.id); void take.run(() => engine.takeBack(a.id)); }}>{take.busy && taking === a.id ? 'Taking back…' : 'Take back'}</button></div>}
      </li>)}</ul>}
      <Failed>{take.error}</Failed>
    </Page>
  );
}

export function Balance({ engine, onFund }: { engine: Engine; onFund: () => void }) {
  const s = engine.state, out = engine.withdrawable, credit = engine.balance - out, ends = s.purses.filter((p) => p.expiry > 0).map((p) => p.expiry);
  return (
    <Page title="Balance" lead={<>Your balance lives in this browser, not in an account with us.</>}>
      <div className="card total"><p className="balance">{usd(engine.balance)}</p><button className="primary" onClick={onFund}>{s.funding ? 'Funding…' : 'Add funds'}</button>
        <dl>{out > 0n && <div><dt>{usd(out)} can be withdrawn</dt><dd>Backed by a deposit on BNB Chain. Withdraw it before {day(Math.min(...ends))}; after that you can still spend it.</dd></div>}
          {credit > 0n && <div><dt>{usd(credit)} is credit</dt><dd>From a card or a free start. It can be spent, not withdrawn.</dd></div>}</dl></div>
      <Backup engine={engine} />
      {(out > 0n || s.exits.length > 0) && <WalkAway engine={engine} />}
    </Page>
  );
}

function WalkAway({ engine }: { engine: Engine }) {
  const [to, setTo] = useState(''), { busy, error, run, setError } = useAction(short), now = useNow(), exits = engine.state.exits, open = exits.filter((x) => !x.doneTx && !x.cancelled);
  return (
    <section className="card exit"><h2>Walk away</h2>
      {engine.withdrawable > 0n && <form onSubmit={(e) => { e.preventDefault(); if (!isAddress(to)) return setError('That is not a BNB Chain address.'); void run(() => engine.walkAway(to)); }}>
        <p>Withdraw {usd(engine.withdrawable)} to any address. The contract pays you, so this works even if Outis is gone.</p>
        <label className="field">Send it to<input value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x…" spellCheck={false} required /></label>
        <p className="note">The wait is {duration(engine.config.window)}, in case the balance was already spent. Allowances you gave out stay with their holders.</p>
        <button disabled={busy}>{busy ? 'Working…' : 'Walk away'}</button></form>}
      {exits.length > 0 && <ul className="exits">{exits.map((x) => <li key={x.nullifier}><b>{usd(x.balance)}</b><span>{x.cancelled ? 'Cancelled: this balance was already spent' : x.doneTx ? <Tx engine={engine} hash={x.doneTx}>Paid</Tx> : x.readyAt * 1000 > now ? `Ready in ${duration(Math.ceil(x.readyAt - now / 1000))}` : 'Ready'}</span></li>)}</ul>}
      {open.some((x) => x.readyAt * 1000 <= now) && <button className="primary" disabled={busy} onClick={() => void run(() => engine.finishExits())}>{busy ? 'Working…' : 'Collect'}</button>}
      <Failed>{error}</Failed>
    </section>
  );
}

function Backup({ engine }: { engine: Engine }) {
  const { busy, error, run } = useAction(short), { google } = engine.credits.offer, saved = engine.state.saved;
  return (
    <section className="card backup"><h2>Backup</h2>
      <p>{engine.needsBackup ? saved ? 'Your backup is older than your balance. Make a new one.' : 'If this browser is cleared without a backup, the balance is gone.' : saved ? `Backed up ${saved.how === 'google' ? 'with your Google account' : 'to a file'}. You need a new backup only after adding funds or giving an Allowance.` : engine.atRisk ? 'Save your balance to get it back on another device, or after logging out.' : 'Nothing worth backing up yet.'}</p>
      {google && <SaveWithGoogle engine={engine} label="Save with Google" />}
      <details><summary>Use a file, or bring a balance back</summary>
        <div className="row"><button onClick={() => saveFile(engine)}>Download a file</button><label className="button">Restore from a file<input type="file" accept="application/json" onChange={(e) => { const f = e.target.files![0]; if (f) void run(async () => { engine.restore(await f.text(), 'file'); location.reload(); }); }} /></label>
          {google && <button disabled={busy} onClick={() => engine.credits.signIn()}>Restore from Google</button>}</div>
        <p className="note">Anyone with the file can spend and withdraw, and it includes your conversations.</p></details>
      <Failed>{error}</Failed>
    </section>
  );
}
/** Shown when someone signs in on a new device and their account has a backup. */
export function Restore({ engine }: { engine: Engine }) {
  const { busy, error, run } = useAction(short), [pass, setPass] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(() => engine.credits.restore(pass)); }}>
      <p>This Google account has a saved balance. Enter the passphrase you chose for it.{engine.balance > 0n && ' What is in this browser now is added to it.'}</p>
      <label className="field">Passphrase<input type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} required /></label>
      <button className="primary" disabled={busy}>{busy ? 'Opening…' : 'Restore'}</button><Failed>{error}</Failed>
    </form>
  );
}

const WHERE = { mixnet: 'Mixnet', direct: 'Direct', files: 'Our server' };
export function Privacy({ flows, detail, direct, engine }: { flows: Flow[]; detail?: string; direct: boolean; engine: Engine }) {
  const groups = Object.values(Object.groupBy(flows, (f) => `${f.route}|${f.what}|${f.host}`)).map((g) => ({ ...g![0]!, n: g!.length, avg: Math.round(g!.reduce((t, f) => t + (f.ms ?? 0), 0) / g!.length), bad: g!.filter((f) => f.ok === false).length }));
  const { google, card } = engine.credits.offer;
  return (
    <Page title="Privacy" lead="Who learns what, and every request this page has made.">
      <div className="scroll"><table><thead><tr><th>Who</th><th>Learns</th><th>Never learns</th></tr></thead><tbody>
        <tr><td>Outis</td><td>That someone with a valid balance asked something, which model, and how long it was</td><td>What you asked, your address, or which balance paid</td></tr>
        <tr><td>The AI provider</td><td>That Outis sent an encrypted question</td><td>What it says, or that you exist</td></tr>
        {google && <tr><td>Google</td><td>That your account signed in to Outis, and when</td><td>Anything you ask or spend</td></tr>}
        {card && <tr><td>Stripe and your bank</td><td>That you bought Outis credit</td><td>Anything you ask, or when</td></tr>}
        <tr><td>Whoever gave you an Allowance</td><td>How much you spent, over how many questions</td><td>What you asked</td></tr></tbody></table></div>
      <h2>What left this page</h2>
      {direct ? <p>This is a local development build. It connects directly, so servers can see your address.</p> : <p>Requests go out through five Nym mixnet hops, so no server sees your address. The only direct downloads are this app’s own public files, which are the same for every visitor. Your browser blocks everything else. {(google || card) && 'Google’s and Stripe’s pages open in their own window and connect directly.'}</p>}
      <Failed>{detail}</Failed>
      <div className="scroll"><table><thead><tr><th>What</th><th>Host</th><th>Route</th><th>Count</th><th>Average</th></tr></thead>
        <tbody>{groups.map((g) => <tr key={`${g.route}${g.what}${g.host}`}><td>{g.what}</td><td>{g.host}</td><td className={g.route}>{WHERE[g.route]}</td><td>{g.n}{g.bad ? `, ${g.bad} failed` : ''}</td><td>{g.avg} ms</td></tr>)}</tbody></table></div>
    </Page>
  );
}
