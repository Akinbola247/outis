import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GatewayInfo, Receipt } from '@outis/core';
import Markdown from 'react-markdown';
import gfm from 'remark-gfm';
import { money, usd, type Engine, type Stage, type Turn } from './engine.ts';
import type { Status } from './net.ts';
import { Trip } from './Paths.tsx';
import { Copy, Dot, Eye, Icon } from './ui.tsx';

const STARTERS = [
  ['clause', 'Check a contract clause', 'What it commits you to', 'Here is a clause from a contract. Say in plain words what it commits us to, and what is unusual about it.\n\n'],
  ['notes', 'Summarise sensitive notes', 'Five points, every date kept', 'Summarise these notes in five short points. Keep every date and number.\n\n'],
  ['code', 'Review unreleased code', 'Security problems, worst first', 'Review this code for security problems. List the most serious one first.\n\n'],
] as const;
const greeting = () => { const h = new Date().getHours(); return `Good ${h < 5 ? 'evening' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}, nobody.`; };

export function Chat({ engine, chat, draft, setChat, info, net, status, strip, onFund, onPrivacy }: { engine: Engine; chat: string | null; /** Typed on the first screen, before signing in. */ draft: string; setChat: (id: string) => void; info?: GatewayInfo; net: { state: string; direct: boolean }; status: Status; strip: ReactNode; onFund: () => void; onPrivacy: () => void }) {
  const s = engine.state, open = s.chats.find((c) => c.id === chat), turns = open?.turns ?? [], [q, setQ] = useState(draft), box = useRef<HTMLTextAreaElement>(null), end = useRef<HTMLDivElement>(null);
  const model = info?.models.find((m) => m.id === s.model) ?? info?.models[0], cap = model && BigInt(model.cap), holder = s.role === 'allowance', claiming = s.free?.step === 'claim';
  const enough = claiming || s.purses.some((p) => (cap ? BigInt(p.note.bal) >= cap : BigInt(p.note.bal) > 0n));
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [turns.length, turns.at(-1)?.a, s.asking?.chat]);
  useEffect(() => { box.current?.focus(); }, [chat]);
  const send = () => {
    const text = q.trim();
    if (!text || s.asking) return;
    if (!enough) return holder ? undefined : onFund();
    setQ(''); setChat(engine.ask(text, open?.id));
  };
  const composer = (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <textarea ref={box} aria-label="Your question" placeholder={turns.length ? 'Reply' : 'What would you rather not ask out loud?'} value={q} rows={turns.length ? 1 : 2} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
      <div className="row">
        <button type="button" className="route" onClick={onPrivacy}><Dot {...net} />{net.direct ? 'Not private' : net.state === 'ready' ? 'Mixnet' : net.state === 'failed' ? 'No mixnet' : 'Connecting…'}</button>
        <select aria-label="Model" value={model?.id ?? ''} onChange={(e) => engine.update((x) => { x.model = e.target.value; })} disabled={!info}>
          {info ? info.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>) : <option value="">Loading models…</option>}</select>
        <button className="go" aria-label="Ask" disabled={!q.trim() || !!s.asking}><svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 16V4M5 9l5-5 5 5" /></svg></button>
      </div>
    </form>
  );
  const small = <p className="small">{!enough && holder ? `There is not enough left to ask${cap ? `: a question sets aside ${money(cap)} while it runs` : ''}. Ask whoever gave you this Allowance for more.` : !enough ? <>There is not enough left to ask. <button className="link" onClick={onFund}>Add funds</button></> : cap ? `Holds ${usd(cap)} while it runs and returns what it doesn’t use. Models make mistakes, so check what matters.` : 'Models make mistakes, so check what matters.'}</p>;
  if (!turns.length) return (
    <div className="empty">
      <div><h1><Eye size={46} />{greeting()}</h1>
        {s.role === 'allowance' && <p className="lead">You have {money(engine.balance)} to ask with{s.name && <>, set aside for {s.name}</>}. Whoever gave it to you sees the total you spend, never your questions.</p>}
        {strip}{composer}
        <div className="starters">{STARTERS.map(([icon, name, about, text]) => <button key={name} onClick={() => { setQ(text); box.current?.focus(); }}><Icon name={icon} /><span><b>{name}</b><small>{about}</small></span></button>)}</div>{small}</div>
    </div>
  );
  return (
    <div className="thread">
      <div className="turns"><div>
        {turns.map((t, i) => <TurnView key={i} t={t} stage={s.asking?.chat === chat && i === turns.length - 1 ? s.asking : null} status={status} test={(info?.provider ?? engine.config.provider) === 'test'} first={s.chats.length === 1 && i === 0} again={i === turns.length - 1 && !s.asking ? () => engine.ask(t.q, chat!, i) : undefined} />)}
        <div ref={end} /></div>
      </div>
      <div className="dock">{strip}{composer}{small}</div>
    </div>
  );
}

function TurnView({ t, stage, status, test, first, again }: { t: Turn; stage: { stage: Stage; since: number } | null; status: Status; test: boolean; /** The very first answer opens its record by itself. */ first: boolean; again?: () => void }) {
  return (
    <article>
      <p className="question">{t.q}</p>
      {/* Pictures are dropped: loading one would go around the mixnet and tell its server that you are here. */}
      {t.a !== undefined && <div className="answer"><Markdown remarkPlugins={[gfm]} disallowedElements={['img']} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>{t.a}</Markdown></div>}
      {t.error && <p className="failed" role="alert">{t.error}</p>}
      {t.a === undefined && !t.error && (stage ? <Trip leg={stage.stage === 'connect' && status.state === 'ready' ? 'prepare' : stage.stage} since={stage.since} step={status.step} attempt={status.attempt} test={test} /> : <p className="working">No answer arrived. Your balance is up to date.</p>)}
      <div className="under">{t.a !== undefined && <Copy text={t.a} label="Copy answer" />}{t.a === undefined && again && <button className="link" onClick={again}>Ask again</button>}</div>
      {t.receipt && <Seen r={t.receipt} direct={status.route === 'direct'} open={first} />}
    </article>
  );
}
/** Who handled one answer and what each of them got, from the request that really went out, and the bill. */
function Seen({ r, direct, open }: { r: Receipt; direct: boolean; open: boolean }) {
  const x = r.sent, hardware = r.signedBy === 'hardware';
  return (
    <details className="slip" open={open}>
      <summary><Icon name="shield" /><span>Who saw this?</span><b>{usd(r.cost, true)}</b></summary>
      <ul className="seen">
        <li><b>{direct ? 'The network' : 'Nym mixnet'}</b><p>{direct ? 'Direct connection. Your address was visible.' : 'The first node saw your address and sealed packets. Nobody after it saw your address.'}</p></li>
        <li><b>Outis</b><div>{x ? <><p>One payment proof and {x.bytes.toLocaleString()} bytes. No name, no account{direct ? '' : ', no address'}.</p>
          <dl><dt>Proof number</dt><dd className="mono">{x.nullifier.slice(0, 18)}…</dd><dt>{x.readable ? 'Question, readable' : 'Question, sealed'}</dt><dd className="mono">{x.question.slice(0, 96)}{x.question.length > 96 && '…'}</dd></dl>
          {x.readable && <p className="warn">Readable because this is the test model. A real model gets it sealed to its hardware.</p>}</> : <p>One payment proof and the request. No name, no account.</p>}</div></li>
        <li><b>{hardware ? 'Sealed machine' : 'Test model'}</b><p>{hardware ? 'The question, inside attested hardware that signed this answer.' : 'The question, on our own server. No AI ran.'}</p></li>
        <li><b>BNB Chain</b><p>Nothing. Spending stays off the chain.</p></li>
      </ul>
      <ul className="ticks"><li><Icon name="check" />Bill matches the price list and the tokens used</li><li><Icon name="check" />{usd(r.refund, true)} of the {usd(r.held, true)} held came back, signed</li><li><Icon name="check" />{hardware ? 'Answer signed by the machine that ran it' : 'Answer signed by our test server, which proves nothing about privacy'}</li></ul>
      <details className="raw"><summary>Receipt</summary><dl>
        <dt>Tokens</dt><dd>{r.usage.prompt_tokens.toLocaleString()} in, {r.usage.completion_tokens.toLocaleString()} out</dd>
        <dt>Model</dt><dd>{r.model}</dd>
        <dt>Signer</dt><dd className="mono">{r.signer}</dd>
        <dt>Request hash</dt><dd className="mono">{r.requestHash}</dd>
        <dt>Answer hash</dt><dd className="mono">{r.responseHash}</dd></dl></details>
    </details>
  );
}
