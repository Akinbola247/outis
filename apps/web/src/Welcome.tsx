// What a visitor sees first: the landing page, which lets people try Outis before it asks for anything, or the sign-in page.
// Both show before the wallet code has loaded, so they must not import any of it.
import { useEffect, useRef, useState } from 'react';
import type { CreditInfo } from '@outis/core';
import { usd } from './format.ts';
import { Paths } from './Paths.tsx';
import { openSignIn, Route, SignIn, useSigningIn } from './SignIn.tsx';
import { Eye, Icon } from './ui.tsx';

/** How someone chose to begin. `ask` is a question to send at once, a file is a backup to restore. */
export type Begin = 'google' | 'free' | 'card' | 'crypto' | { ask: string } | File;
export const TEST_MODEL = 'Test model: answers are made up and prompts are not private. Don’t type anything secret.';
interface Front { offer: CreditInfo; testnet: boolean; /** Answers come from the test model. */ test: boolean; proof?: { what: string; hash: string }[]; explorer: string; net: { state: string; direct: boolean }; busy?: boolean; onBegin: (b: Begin) => void }
export const Welcome = (p: Front) => useSigningIn() ? <SignIn {...p} /> : <Landing {...p} />;

/** Made-up people with a real reason not to ask a chatbot. */
const PEOPLE = [
  { job: 'Lawyer', who: 'Dana Reyes', paid: 'Visa ending 4417', from: 'Chicago', asks: 'Our client was fired after reporting the fraud. Can she still claim her bonus?' },
  { job: 'Doctor', who: 'Dr Samir Haddad', paid: 'Clinic card ending 9023', from: 'Leeds', asks: 'My patient stopped her HIV medication and won’t tell her husband. What can I say to him?' },
  { job: 'Founder', who: 'Mei Lindqvist', paid: 'Amex ending 1008', from: 'Stockholm', asks: 'We have eleven weeks of cash left. Do I have to tell the team before we sign the merger?' },
];
const YOU = { who: 'Your name', paid: 'Your card', from: 'Your address' };
// Kept outside the component, because the page is drawn again when the wallet has loaded.
let typed = PEOPLE[0]!.asks, side: Side = 'chatbot', settled = false;
type Side = 'chatbot' | 'outis';
function Landing({ offer, testnet, test, proof, explorer, net, busy, onBegin }: Front) {
  const { free, open, google } = offer, quick = google || open, how = useRef<HTMLElement>(null);
  const [text, setText] = useState(typed), [at, setAt] = useState(side);
  const turn = (v: Side) => { settled = true; side = v; setAt(v); }, type = (t: string) => { typed = t; setText(t); };
  // Turns once by itself, so that the point is made even to someone who touches nothing.
  useEffect(() => { if (settled) return; const t = setTimeout(() => turn('outis'), 1800); return () => clearTimeout(t); }, [at]);
  return (
    <main className="welcome">
      <section className="hero">
        <header><div className="brand"><Eye /><span>Outis</span>{testnet && <em>Testnet</em>}</div>
          <nav><button className="plain" onClick={() => how.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>How it works</button><button onClick={openSignIn}>Sign in</button></nav></header>
        <div className="stage">
          <div className="pitch">
            <svg className={`lid${at === 'chatbot' ? ' open' : ''}`} viewBox="0 0 360 202" aria-hidden="true" fill="currentColor">
              <circle cx="180" cy="74" r="29" /><path className="upper" d="M10 74C90 180 270 180 350 74C268 140 92 140 10 74Z" /><path d="M10 74C90 180 270 180 350 74C268 140 92 140 10 74Z" />
              <g className="lashes"><path d="M174 164h12l5 36h-22zM103 153l-10-6-23 30 18 11zM257 153l10-6 23 30-18 11z" /></g></svg>
            <h1>Ask as nobody.</h1>
            <p className="lead">Private AI for the questions you can’t paste into a chatbot: client files, patient notes, unreleased code.</p>
          </div>
          <div className="demo">
            <Ask text={text} onText={type} ask={quick ? (q) => onBegin({ ask: q }) : undefined} open={open} busy={busy} />
            <Record text={text} at={at} onTurn={turn} />
          </div>
        </div>
        <footer><Route net={net} /></footer>
      </section>
      <section className="how" ref={how}>
        <h2>Your question and your money take different roads.</h2>
        <p className="lead">Nobody on either road can match the two. Pick a stop to see what it learns.</p>
        <Paths test={test} />
      </section>
      <section className="facts">
        <h2>Why not use the chatbot you already have?</h2>
        <dl>
          <div><dt>It knows who asked</dt><dd>A chatbot account ties every question to your name, card and address. Outis gets a proof that somebody paid, and can’t tell who.</dd></div>
          <div><dt>It can read what you asked</dt><dd>Here, your question is encrypted to attested hardware before it leaves the browser. We carry it and can’t open it.</dd></div>
          <div><dt>It bills by the seat</dt><dd>Give a person or an agent a link with a hard limit instead. You see what they spend, never what they ask.</dd></div>
          <div><dt>You take its word for it</dt><dd>Every Outis answer comes with a receipt signed by the machine that ran it. Your browser checks it, down to the price.</dd></div>
        </dl>
      </section>
      {!!proof?.length && <section className="proven">
        <h2>It already happened, in public.</h2>
        <p className="lead">A full run on {testnet ? 'BNB Chain’s test network' : 'BNB Chain'}, including an attempt to cheat. Look up any step.</p>
        <ol>{proof.map((x) => <li key={x.hash}><a href={`${explorer}/tx/${x.hash}`} target="_blank" rel="noreferrer"><span>{x.what}</span><code>{x.hash.slice(0, 10)}…</code><Icon name="out" /></a></li>)}</ol>
      </section>}
      <section className="begin">
        <h2>{quick && BigInt(free) > 0n ? 'Your first questions are on us.' : 'Add a few dollars and ask.'}</h2>
        <button className="primary" onClick={openSignIn}>Get started</button>
      </section>
    </main>
  );
}

/** The same box as in the app. Whatever is in it can be asked at once. */
function Ask({ text, onText, ask, open, busy }: { text: string; onText: (t: string) => void; /** Missing if there is no free credit to ask with. */ ask?: (q: string) => void; open: boolean; busy?: boolean }) {
  const send = () => { if (!busy && text.trim()) ask ? ask(text) : openSignIn(); };
  return (
    <div className="ask">
      <div className="box">
        <textarea id="try" aria-label="Your question" placeholder="What would you never tell a chatbot?" value={text} rows={2} maxLength={400} spellCheck={false} onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
        <div><p className="note">{busy ? 'Opening your wallet…' : open ? 'Free, no account' : 'Nothing is sent until you press Ask'}</p><button className="primary" disabled={busy || !text.trim()} onClick={send}>Ask it as nobody</button></div>
      </div>
      <div className="who-asks" role="group" aria-label="Examples">{PEOPLE.map((x) => <button key={x.job} aria-pressed={text === x.asks} onClick={() => onText(x.asks)}>{x.job}</button>)}
        <button aria-pressed={!PEOPLE.some((x) => x.asks === text)} onClick={() => { onText(''); document.getElementById('try')?.focus(); }}>You</button></div>
    </div>
  );
}

/** What is on file afterwards: at a chatbot, and here. The question is really encrypted, with a throwaway key, to show what an outsider would hold. */
function Record({ text, at, onTurn }: { text: string; at: Side; onTurn: (v: Side) => void }) {
  const [sealed, setSealed] = useState('');
  useEffect(() => {
    let current = true;
    void (async () => {
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
      const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: crypto.getRandomValues(new Uint8Array(12)) }, key, new TextEncoder().encode(text.padEnd(64)));
      if (current) setSealed(Array.from(new Uint8Array(out), (b) => b.toString(16).padStart(2, '0')).join(''));
    })();
    return () => { current = false; };
  }, [text]);
  const person = PEOPLE.find((x) => x.asks === text), { who, paid, from } = person ?? YOU, hidden = at === 'outis';
  const row = (label: string, seen: string, cover: string, code = false) => <div><dt>{label}</dt><dd><span aria-hidden={hidden}>{seen}</span><em className={code ? 'mono' : ''} aria-hidden={!hidden}>{cover}</em></dd></div>;
  return (
    <section className={`record ${at}`} aria-label="What stays on file">
      <header><h2>What stays on file</h2><div role="group" aria-label="With"><button aria-pressed={!hidden} onClick={() => onTurn('chatbot')}>A chatbot</button><button aria-pressed={hidden} onClick={() => onTurn('outis')}>Outis</button></div></header>
      <dl>{row('Who', who, 'Nobody')}{row('Paid with', paid, 'A proof that somebody paid')}{row('From', from, 'Somewhere in the mixnet')}{row('Asked', text || 'Nothing yet', sealed, true)}</dl>
      {person && <p className="note">{person.who} is made up.</p>}
    </section>
  );
}
