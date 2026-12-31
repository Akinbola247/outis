// The pages beside the conversation: Team, Balance and Privacy.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { isAddress } from 'viem';
import { Protect, saveFile } from './Account.tsx';
import { micro, money, short, usd, type Engine } from './engine.ts';
import { compareAddresses, report, seconds, summarise, tryToLeak, type Attempt, type Seen } from './check.ts';
import type { Flow, Status } from './net.ts';
import { Paths } from './Paths.tsx';
import { usesPasskey } from './safe.ts';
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
  const { error, run } = useAction(short), { google } = engine.credits.offer, { on } = engine.credits;
  return (
    <section className="card backup"><h2>{on ? 'Backed up automatically' : 'Backup'}</h2>
      {!on && <p>{google ? 'Turn this on once. From then on your balance saves itself, locked so that only you can open it.' : 'If this browser is cleared without a backup, the balance is gone.'}</p>}
      {google && <Protect engine={engine} />}
      <details open={!google || undefined}><summary>Backup files</summary>
        <div className="row"><button onClick={() => saveFile(engine)}>Download a file</button><label className="button">Restore from a file<input type="file" accept="application/json" onChange={(e) => { const f = e.target.files![0]; if (f) void run(async () => { engine.restore(await f.text(), 'file'); location.reload(); }); }} /></label></div>
        <p className="note">Anyone with the file can spend and withdraw, and it includes your conversations.</p></details>
      <Failed>{error}</Failed>
    </section>
  );
}
/** Shown when someone signs in and their account has a backup. */
export function Restore({ engine }: { engine: Engine }) {
  const { busy, error, run } = useAction(short), [pass, setPass] = useState(''), [lost, setLost] = useState(false), passkey = usesPasskey(engine.state.offered!.backup!), [asking, setAsking] = useState(passkey);
  // The passkey is asked for at once. Some browsers want a click first, and then the button is there.
  useEffect(() => { if (passkey) void engine.credits.restore().catch(() => {}).finally(() => setAsking(false)); }, []);
  if (lost) return <><p>Then you can start a new backup. The old one is deleted, along with any balance that only it holds. Nobody can open it for you.</p>
    <div className="row"><button onClick={() => setLost(false)}>Go back</button><button className="destroy" onClick={() => engine.update((x) => { x.offered = undefined; x.fresh = true; x.later = undefined; })}>Delete it and start again</button></div></>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(() => engine.credits.restore(passkey ? undefined : pass)); }}>
      <p>{passkey ? 'Confirm that it’s you, and your balance is back.' : 'This browser hasn’t opened your backup before. Enter your passphrase once, and it won’t ask again here.'}{engine.balance > 0n && ' What is in this browser now is added to it.'}</p>
      {!passkey && <label className="field">Passphrase<input type="password" autoFocus autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} required /></label>}
      <button className="primary" autoFocus={passkey} disabled={busy || asking}>{busy || asking ? 'Opening…' : passkey ? 'Open with your passkey' : 'Open'}</button><Failed>{error}</Failed>
      <button type="button" className="link" onClick={() => setLost(true)}>I can’t open it</button>
    </form>
  );
}

const WHERE = { mixnet: 'Mixnet, questions', named: 'Mixnet, money and sign-in', direct: 'Direct', files: 'Our server' };
export function Privacy({ flows, status, test, direct, engine }: { flows: Flow[]; status: Status; test: boolean; direct: boolean; engine: Engine }) {
  const rows = summarise(flows), { google, card } = engine.credits.offer, address = useAction(short), leak = useAction(short), [seen, setSeen] = useState<Seen>(), [leaks, setLeaks] = useState<Attempt[]>();
  const done = () => engine.update((x) => { x.tour = { ...x.tour, checked: true }; });
  const save = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([report({ network: engine.config.network, status, rows, seen, leaks })], { type: 'text/markdown' })); a.download = 'outis-routing-report.md'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000); };
  return (
    <Page title="Don’t trust us. Test us." lead="Two tests you can run now, and a record of every request this page has made.">
      <div className="tests">
        <section className="card"><h2>Which address do we see?</h2>
          {seen ? <><dl className="versus"><div><dt>Without the mixnet</dt><dd>{seen.direct}</dd></div><div><dt>When you ask</dt><dd>{seen.mixnet}</dd></div><div><dt>When you sign in or pay</dt><dd>{seen.named}</dd></div></dl><p className={seen.same ? 'failed' : 'passed'}>{seen.same ? direct ? 'The same, because this build has no mixnet.' : 'They are the same. Don’t ask anything private, and tell us.' : seen.joined ? 'We can’t see where you are. This time both ways out were the same, so wait a while between paying and asking.' : 'All different. We can’t see where you are, or that it was you both times.'}</p></>
            : <p>Our server reports the address it sees: directly, when you ask, and when you sign in or pay. Those last two never share a connection. The direct request is made only for this test.</p>}
          <button disabled={address.busy} onClick={() => void address.run(async () => { setSeen(await compareAddresses(engine.config.gatewayUrl)); done(); })}>{address.busy ? 'Asking through the mixnet…' : seen ? 'Compare again' : 'Compare'}</button><Failed>{address.error}</Failed></section>
        <section className="card"><h2>Can this page go around it?</h2>
          {leaks ? <><ul className="leaks">{leaks.map((x) => <li key={x.name} className={x.blocked ? '' : 'failed'}>{x.name}<b>{x.blocked ? 'Blocked' : 'Not blocked'}</b></li>)}</ul><p className="note">One door has to stay open: the sockets Nym itself uses. Hostile code inside this page could find them, so Outis loads no code from other companies.</p></>
            : <p>Eight ways a web page can reach another server without telling you. Each should be blocked.</p>}
          <button disabled={leak.busy || direct} onClick={() => void leak.run(async () => { setLeaks(await tryToLeak()); done(); })}>{leak.busy ? 'Trying…' : leaks ? 'Try again' : 'Try to leak'}</button>{direct && <p className="note">Not in this build: it connects directly.</p>}<Failed>{leak.error}</Failed></section>
      </div>
      <div className="head"><h2>What left this page</h2><button onClick={save}>Save as a report</button></div>
      <p>{direct ? 'This is a local development build. It connects directly, so servers can see your address.' : <>Everything that could name you goes through five Nym hops. The app’s own files come straight from our server and are the same for everyone. {status.took && `Connecting took ${seconds(status.took)} this time.`}</>}</p>
      <Failed>{status.detail}</Failed>
      <div className="scroll"><table><thead><tr><th>What</th><th>Host</th><th>Route</th><th>Requests</th><th>First</th><th>Typical</th></tr></thead>
        <tbody>{rows.map((g) => <tr key={`${g.route}${g.what}${g.host}`}><td>{g.what}</td><td>{g.host}</td><td className={g.route}>{WHERE[g.route]}</td><td>{g.n}{g.failed ? `, ${g.failed} failed` : ''}</td><td>{seconds(g.first)}</td><td>{g.typical !== null && seconds(g.typical)}</td></tr>)}</tbody></table></div>
      <h2>Who learns what</h2>
      <Paths test={test} />
      {(google || card) && <p className="note">{google && 'If you sign in, Google learns that your account opened Outis, and when. '}{card && 'If you pay by card, Stripe and your bank learn that you bought credit. '}Both open in their own window and connect directly. Neither learns what you ask.</p>}
    </Page>
  );
}
