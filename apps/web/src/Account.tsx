// Who is signed in, and the way out. Outis knows no names, so the account is always "Nobody".
import { useState, type ReactNode } from 'react';
import { short, usd, type Engine } from './engine.ts';
import { MIN_PASSPHRASE } from './seal.ts';
import { Eye, Failed, Google, Icon, useAction } from './ui.tsx';

export function Account({ engine, onBalance, onLogOut }: { engine: Engine; onBalance: () => void; onLogOut: () => void }) {
  const s = engine.state, holder = s.role === 'allowance', google = engine.credits.offer.google && !holder;
  const item = (icon: ReactNode, text: string, f: () => void) => <button popoverTarget="account" popoverTargetAction="hide" onClick={f}>{icon}{text}</button>;
  return <>
    <button className="who" popoverTarget="account"><i><Eye size={24} /></i><span><b>{holder ? s.name || 'Guest' : 'Nobody'}</b><small>{holder ? 'Using an Allowance' : s.google ? 'Signed in with Google' : 'Not signed in'}</small></span><Icon name="more" /></button>
    <div id="account" popover="auto">
      {google && !s.google && item(<Google />, 'Continue with Google', () => engine.credits.signIn())}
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
/** Asks for the passphrase twice, because nobody can put a typing mistake right later. */
export function SaveWithGoogle({ engine, label, then }: { engine: Engine; label: string; then?: () => void }) {
  const { busy, error, run, setError } = useAction(short), [pass, setPass] = useState(''), [again, setAgain] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (pass !== again) return setError('The two passphrases are not the same.'); void run(async () => { await engine.credits.save(pass); setPass(''); setAgain(''); then?.(); }); }}>
      <label className="field">Passphrase<input type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} minLength={MIN_PASSPHRASE} required placeholder="A few random words" /></label>
      <label className="field">Repeat it<input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required /></label>
      <p className="note">Your browser locks the backup with this before sending it. We can’t open it or reset the passphrase, so write it down.</p>
      <div className="row"><button className="google" disabled={busy}><Google />{busy ? 'Finish in the Google window…' : label}</button>{busy && <button type="button" className="link" onClick={() => engine.credits.cancelLogin()}>Cancel</button>}</div>
      <Failed>{error}</Failed>
    </form>
  );
}

export function LogOut({ engine }: { engine: Engine }) {
  const s = engine.state, { busy, error, run } = useAction(short), [lose, setLose] = useState(false), [filed, setFiled] = useState(false), n = s.chats.length;
  const out = () => run(async () => engine.logOut()), file = () => { saveFile(engine); setFiled(true); };
  const button = <><button className="primary" disabled={busy} onClick={out}>Log out</button><Failed>{error}</Failed></>;
  if (engine.busy) return <p>{engine.busy}</p>;
  if (s.role === 'allowance') return <><p>This removes the Allowance and its chats from this browser. To come back, open your link again, so make sure you still have it.</p>{button}</>;
  const chats = n > 0 && !filed && <p>{n === 1 ? 'Your chat is' : `Your ${n} chats are`} only in this browser, and logging out deletes {n === 1 ? 'it' : 'them'}. <button className="link" onClick={file}>Download everything first</button></p>;
  if (engine.atRisk && !lose) return <>
    <p>{engine.balance > 0n ? <>Your <b>{usd(engine.balance)}</b> is</> : 'Your wallet is'} only in this browser. Save it before you log out, or it is gone.</p>
    {engine.credits.offer.google && <SaveWithGoogle engine={engine} label="Save with Google and log out" then={() => engine.logOut()} />}
    {chats || <p>You can also <button className="link" onClick={file}>download a backup file</button>.</p>}
    <button className="link danger" onClick={() => setLose(true)}>Log out without saving</button></>;
  if (engine.atRisk) return <><p>This deletes {engine.balance > 0n ? <b>{usd(engine.balance)}</b> : 'your wallet'}{n > 0 && ` and ${n === 1 ? 'your chat' : `your ${n} chats`}`} for good. Nobody can bring it back, and that includes us.</p>
    <div className="row"><button onClick={() => setLose(false)}>Go back</button><button className="destroy" disabled={busy} onClick={out}>Delete and log out</button></div><Failed>{error}</Failed></>;
  return <>
    <p>{engine.balance === 0n ? 'There is no balance to lose here.' : s.saved?.how === 'google' && !filed ? 'Your balance is saved. To get it back, continue with Google and enter your passphrase.' : 'Your balance is in the backup file you downloaded. To get it back, open that file from the first screen. Anyone who has the file can spend it.'}</p>
    {chats}{button}</>;
}
