import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { GatewayInfo } from '@outis/core';
import { Account, LogOut, Protect } from './Account.tsx';
import { Chat } from './Chat.tsx';
import { short, usd, type Chat as Chats, type Engine } from './engine.ts';
import type { PoolRequest } from '@outis/pool';
import { Fund, PayFor, type Way } from './Fund.tsx';
import { connect, network } from './net.ts';
import { Balance, Privacy, Restore, Team } from './pages.tsx';
import { doing, Progress } from './Progress.tsx';
import { Tour } from './Tour.tsx';
import { Dialog, Google, Icon, Mark, Theme } from './ui.tsx';
import { closeSignIn } from './SignIn.tsx';
import { TEST_MODEL, type Begin, type Front } from './Welcome.tsx';

type View = 'chat' | 'team' | 'balance' | 'privacy';
/** Conversations by age, newest first. */
function byAge(chats: Chats[]) {
  const today = new Date().setHours(0, 0, 0, 0), name = (at: number) => (at >= today ? 'Today' : at >= today - 6 * 86_400_000 ? 'This week' : 'Earlier');
  return Object.entries(Object.groupBy([...chats].sort((a, b) => b.at - a.at), (c) => name(c.at))) as [string, Chats[]][];
}
/** `first` is what someone clicked on the first screen while the wallet was still loading. That screen is drawn by Shell, and `show` sets
 * what is on it, or takes it away. */
export function App({ engine, first, pay, show }: { engine: Engine; first?: Begin; /** Somebody's request, from the link that was opened. */ pay?: { amount: string; request: PoolRequest }; show: (front: Front | null) => void }) {
  const s = useSyncExternalStore(engine.subscribe, engine.get), net = useSyncExternalStore(network.subscribe, network.get), direct = net.status.route === 'direct';
  const [view, setView] = useState<View>('chat'), [chat, setChat] = useState<string | null>(null), [menu, setMenu] = useState(false), [fund, setFund] = useState<Way | true | null>(null);
  const [info, setInfo] = useState<GatewayInfo>(), [problem, setProblem] = useState(''), [leaving, setLeaving] = useState(false), [asked, setAsked] = useState(pay), [draft, setDraft] = useState('');
  const start = () => {
    setProblem('');
    connect().then(() => engine.client.info()).then((i) => { setInfo(i); void engine.runFunding(); void engine.credits.run(); void engine.credits.watch(); return engine.sync(); }).then(() => void engine.reachChain()).catch((e) => setProblem(short(e)));
  };
  useEffect(start, [engine]);
  const begin = (b: Begin) => {
    if (b === 'google') engine.credits.signIn();
    else if (b === 'free') engine.credits.start();
    else if (b === 'card') setFund('card');
    else if (b === 'crypto') setFund(engine.config.pool ? 'pool' : 'straight');
    else if ('ask' in b) {
      // With open credit the question goes out at once. Otherwise it waits in the box until the sign-in is done.
      if (engine.credits.offer.open) { engine.credits.start(); setChat(engine.ask(b.ask)); } else { setDraft(b.ask); engine.credits.signIn(); }
    } else b.text().then((t) => { engine.restore(t, 'file'); location.reload(); }).catch((e) => engine.update((x) => { x.notice = e instanceof SyntaxError ? 'That is not an Outis backup file.' : short(e); }));
  };
  useEffect(() => { if (first) begin(first); }, []);
  useEffect(() => { engine.credits.keep(); return engine.subscribe(engine.credits.keep); }, [engine]);
  useEffect(() => { const t = setTimeout(() => void engine.warm(), 4000); return () => clearTimeout(t); }, [engine]);
  const holder = s.role === 'allowance', status = { state: net.status.state, direct };
  const isNew = !holder && !s.purses.length && !s.chats.length && !s.funding && !s.exits.length && !s.cards.some((c) => c.since) && s.free?.step !== 'claim' && !s.offered;
  useEffect(() => { if (!isNew) closeSignIn('replaceState'); }, [isNew]);
  const go = (v: View, c: string | null = null) => { setView(v); setChat(c); setMenu(false); };
  // Once, right after signing in. It closes by itself when backups are on.
  // Here and not in the window, because a visitor who paid for somebody goes back to the landing page, and that draws the window anew.
  const paying = !!s.funding, paid = useRef(paying); useEffect(() => { if (paid.current && !paying) setFund(null); paid.current = paying; }, [paying]);
  const ask = !holder && !!s.writer && !s.safe && !s.offered?.backup && !s.later && !s.free && !leaving && !asked && fund === null;
  const dialogs = <>
    <Dialog open={fund !== null} title={s.funding ? doing(s.funding) : 'Add funds'} onClose={() => setFund(null)}><Fund engine={engine} connecting={net.named.state === 'connecting'} zcash={info?.zcash ?? null} first={fund === true || fund === null ? undefined : fund} close={() => setFund(null)} /></Dialog>
    <Dialog open={!!s.offered?.backup} title="Welcome back" onClose={() => engine.update((x) => { x.offered = undefined; x.later = true; })}><Restore engine={engine} /></Dialog>
    <Dialog open={ask} title="Never lose your balance" onClose={() => engine.update((x) => { x.later = true; })}><p>You’re signed in. Turn this on once and your balance saves itself from now on, locked so that not even we can open it.</p><Protect engine={engine} /></Dialog>
    <Dialog open={!!asked} title="Pay for somebody" onClose={() => setAsked(undefined)}>{asked && <PayFor engine={engine} {...asked} onPay={() => { setAsked(undefined); setFund(true); }} />}</Dialog>
    <Dialog open={leaving} title="Log out" onClose={() => setLeaving(false)}><LogOut engine={engine} /></Dialog></>;
  const strip = <><Progress engine={engine} net={s.funding ? net.named.state : net.status.state} quiet={!!s.asking && view === 'chat' && chat === s.asking.chat} onOpen={() => setFund(true)} />{problem && <p className="strip bad" role="alert">{problem} <button className="link" onClick={start}>Try again</button></p>}</>;
  // Known from the settings file, so nobody types a secret before seeing it.
  const { config } = engine, test = (info?.provider ?? config.provider) === 'test', warning = test && <p className="strip">{TEST_MODEL}</p>;
  useLayoutEffect(() => show(isNew ? { offer: engine.credits.offer, testnet: config.chainId === 97, test, proof: config.proof, explorer: config.explorer, net: status, onBegin: begin } : null));
  if (isNew) return <>{(s.free || s.notice || problem) && <div className="floating">{strip}</div>}{dialogs}</>;
  const item = (v: View, icon: 'team' | 'shield', name: string, extra?: string) => <button className={view === v ? 'on' : ''} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}><Icon name={icon} />{name}{extra && <span>{extra}</span>}</button>;
  return (
    <div className={`app${menu ? ' menu' : ''}`}>
      <aside aria-label="Sidebar">
        <header className="brand"><Mark /><span>Outis</span>{engine.config.chainId === 97 && <em>Testnet</em>}<Theme /></header>
        <button className="new" onClick={() => go('chat')}><Icon name="plus" />New chat</button>
        <nav>{!holder && item('team', 'team', 'Team', s.allowances.filter((a) => !a.takenBack).length ? String(s.allowances.filter((a) => !a.takenBack).length) : undefined)}{item('privacy', 'shield', 'Privacy')}</nav>
        <div className="chats">{byAge(s.chats).map(([age, list]) => <section key={age}><h2>{age}</h2><ul>{list.map((c) => <li key={c.id} className={view === 'chat' && chat === c.id ? 'on' : ''}><button onClick={() => go('chat', c.id)}>{c.title}</button>
          <button className="remove" aria-label={`Delete ${c.title}`} disabled={s.asking?.chat === c.id} onClick={() => { engine.deleteChat(c.id); if (chat === c.id) setChat(null); }}><Icon name="close" /></button></li>)}</ul></section>)}
          {!s.chats.length && <p className="note">Your chats will appear here. They stay in this browser, and we have no copy.</p>}</div>
        {!holder && <Tour engine={engine} go={(v) => go(v)} onFund={() => { setMenu(false); setFund(engine.config.pool ? 'pool' : 'straight'); }} />}
        {engine.credits.offer.google && !holder && !engine.credits.on && s.free?.step !== 'google' && !s.free?.token && <div className="keep">{s.writer ? <><p><b>Backup is off</b>Turn it on and your balance saves itself.</p><button onClick={() => engine.update((x) => { x.later = undefined; })}>Turn on backup</button></> : <><p><b>You’re not signed in</b>Sign in to save your balance and use it on other devices.</p><button className="google" onClick={() => engine.credits.signIn()}><Google />Continue with Google</button></>}</div>}
        <footer>{holder ? <div className="purse"><span>{s.name || 'Your Allowance'}</span><b>{usd(engine.balance)}</b></div>
          : <><button className={`purse${view === 'balance' ? ' on' : ''}`} onClick={() => go('balance')}><span>Balance{engine.needsBackup && <small>Back it up</small>}</span><b>{usd(engine.balance)}</b></button><button onClick={() => setFund(true)}>{s.funding ? 'Funding…' : 'Add funds'}</button></>}
          <Account engine={engine} onBalance={() => go('balance')} onLogOut={() => { setMenu(false); setLeaving(true); }} /></footer>
      </aside>
      <button className="shade" aria-label="Close menu" onClick={() => setMenu(false)} />
      <main>
        <header className="bar"><button className="icon-only" aria-label="Open menu" onClick={() => setMenu(true)}><Icon name="menu" /></button><Mark size={30} /><b>{usd(engine.balance)}</b></header>
        {warning}
        {view === 'chat' ? <Chat engine={engine} chat={chat} draft={draft} setChat={(c) => go('chat', c)} info={info} net={status} status={net.status} strip={strip} onFund={() => setFund(true)} onPrivacy={() => go('privacy')} />
          : <>{(s.funding || problem) && <div className="floating">{strip}</div>}{view === 'team' ? <Team engine={engine} hold={info?.models.map((m) => BigInt(m.cap)).reduce((a, b) => (a < b ? a : b))} /> : view === 'balance' ? <Balance engine={engine} onFund={() => setFund(true)} />
            : <Privacy engine={engine} flows={net.flows} status={net.status} test={(info?.provider ?? engine.config.provider) === 'test'} direct={direct} />}</>}
      </main>
      {dialogs}
    </div>
  );
}
