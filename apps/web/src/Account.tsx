// Who is signed in, and the way out. Outis knows no names, so the account is always "Nobody".
import { useEffect, useState, type ReactNode } from 'react';
import { short, usd, type Engine } from './engine.ts';
import { hasPasskeys, MIN_PASSPHRASE, NoPasskey } from './safe.ts';
import { Failed, Google, Icon, Mark, useAction } from './ui.tsx';

export function Account({ engine, onBalance, onLogOut }: { engine: Engine; onBalance: () => void; onLogOut: () => void }) {
  const s = engine.state, holder = s.role === 'allowance', google = engine.credits.offer.google && !holder;
  const item = (icon: ReactNode, text: string, f: () => void) => <button popoverTarget="account" popoverTargetAction="hide" onClick={f}>{icon}{text}</button>;
  return <>
    <button className="who" popoverTarget="account"><i><Mark size={24} /></i><span><b>{holder ? s.name || 'Guest' : 'Nobody'}</b><small>{holder ? 'Using an Allowance' : s.google ? 'Signed in with Google' : 'Not signed in'}</small></span><Icon name="more" /></button>
    <div id="account" popover="auto">
      {google && !s.writer && item(<Google />, 'Continue with Google', () => engine.credits.signIn())}
      {!holder && item(<Icon name="wallet" />, 'Balance and backup', onBalance)}
      {item(<Icon name="out" />, 'Log out', onLogOut)}
    </div>
  </>;
}

/** Downloads everything, conversations included. */
export function saveFile(engine: Engine) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([engine.backup()], { type: 'application/json' })); a.download = 'outis-backup.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000); engine.saved('file');
}
/** Turns on automatic backup, one step at a time: Google says where to keep it, a passkey locks it. After that nobody has to think of it again. */
export function Protect({ engine }: { engine: Engine }) {
  const s = engine.state, { busy, error, run } = useAction(short), [words, setWords] = useState(false), [pass, setPass] = useState('');
  useEffect(() => { void hasPasskeys().then((ok) => { if (!ok) setWords(true); }); }, []);
  if (engine.credits.on) return <p className="kept"><Icon name={engine.unsaved ? 'shield' : 'check'} /><span>{s.safe!.error ?? (engine.unsaved ? 'Saving your balance…' : `Your balance saves itself. Continue with Google to get it back. A new device also asks for your ${s.safe!.head.startsWith('v2.') ? 'passkey' : 'passphrase'}, once.`)}</span></p>;
  if (!s.writer) { const waiting = s.free?.step === 'google' || !!s.free?.token; return <div className="row"><button className="google" disabled={waiting} onClick={() => engine.credits.signIn()}><Google />{waiting ? 'Finish in the Google window…' : 'Continue with Google'}</button>{waiting && <button className="link" onClick={() => engine.credits.cancel()}>Cancel</button>}</div>; }
  const touch = () => run(async () => { try { await engine.credits.protect(); } catch (e) { if (e instanceof NoPasskey) setWords(true); throw e; } });
  return words
    ? <form onSubmit={(e) => { e.preventDefault(); void run(() => engine.credits.protect(pass)); }}>
        <label className="field">Choose a passphrase<input type="text" autoComplete="off" spellCheck={false} autoCapitalize="none" value={pass} onChange={(e) => setPass(e.target.value)} minLength={MIN_PASSPHRASE} required placeholder="A few random words" /></label>
        <p className="note">You need it once on each new device, and never again on this one. We can’t reset it, so write it down.</p>
        <button className="primary" disabled={busy}>{busy ? 'Turning on…' : 'Turn on automatic backup'}</button><Failed>{error}</Failed></form>
    : <div className="touch"><button className="primary" autoFocus disabled={busy} onClick={touch}>{busy ? 'Waiting for your passkey…' : 'Turn on automatic backup'}</button>
        <button className="link" disabled={busy} onClick={() => setWords(true)}>Use a passphrase instead</button><Failed>{error}</Failed></div>;
}

export function LogOut({ engine }: { engine: Engine }) {
  const s = engine.state, { busy, error, run } = useAction(short), [lose, setLose] = useState(false), [filed, setFiled] = useState(false), [shared, setShared] = useState(false), n = s.chats.length, { on } = engine.credits;
  const out = () => run(async () => { if (on && engine.atRisk && !lose) await engine.credits.save(); engine.logOut(shared); }), file = () => { saveFile(engine); setFiled(true); };
  const button = <><button className="primary" disabled={busy} onClick={out}>{busy ? 'Saving…' : 'Log out'}</button><Failed>{error}</Failed></>;
  if (engine.busy) return <p>{engine.busy}</p>;
  if (s.role === 'allowance') return <><p>This removes the Allowance and its chats from this browser. To come back, open your link again, so make sure you still have it.</p>{button}</>;
  const chats = n > 0 && !filed && <p>{n === 1 ? 'Your chat is' : `Your ${n} chats are`} only in this browser, and logging out deletes {n === 1 ? 'it' : 'them'}. <button className="link" onClick={file}>Download everything first</button></p>;
  if (lose || (engine.atRisk && on && s.safe!.error && !filed)) return <>{s.safe?.error && <p>{s.safe.error}</p>}<p>This deletes {engine.balance > 0n ? <b>{usd(engine.balance)}</b> : 'your wallet'}{n > 0 && ` and ${n === 1 ? 'your chat' : `your ${n} chats`}`} for good. Nobody can bring it back, and that includes us.</p>
    <div className="row"><button onClick={() => (lose ? setLose(false) : file())}>{lose ? 'Go back' : 'Download a backup file'}</button><button className="destroy" disabled={busy} onClick={() => run(async () => engine.logOut())}>Delete and log out</button></div><Failed>{error}</Failed></>;
  if (engine.atRisk && !on && !filed) return <>
    <p>{engine.balance > 0n ? <>Your <b>{usd(engine.balance)}</b> is</> : 'Your wallet is'} only in this browser. Save it before you log out, or it is gone.</p>
    {engine.credits.offer.google && <Protect engine={engine} />}
    {chats || <p>You can also <button className="link" onClick={file}>download a backup file</button>.</p>}
    <button className="link danger" onClick={() => setLose(true)}>Log out without saving</button></>;
  return <>
    <p>{on ? 'Your balance is saved. Continue with Google to get it back.' : engine.balance === 0n ? 'There is no balance to lose here.' : 'Your balance is in the backup file you downloaded. To get it back, open that file from the sign-in page. Anyone who has the file can spend it.'}</p>
    {chats}
    {on && <label className="check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />Shared computer? Ask for my {s.safe!.head.startsWith('v2.') ? 'passkey' : 'passphrase'} next time.</label>}{button}</>;
}
