// What a visitor sees first: the landing page, which lets people try Outis before it asks for anything, or the sign-in page.
// Both show before the wallet code has loaded, so they must not import any of it.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { CreditInfo } from '@outis/core';
import { usd } from './format.ts';
import { Paths } from './Paths.tsx';
import { openSignIn, Route, SignIn, useSigningIn } from './SignIn.tsx';
import { Icon, Mark, Sticker, Theme } from './ui.tsx';

/** How someone chose to begin. `ask` is a question to send at once, a file is a backup to restore. */
export type Begin = 'google' | 'free' | 'card' | 'crypto' | { ask: string } | File;
export const TEST_MODEL = 'Test model: answers are made up and prompts are not private. Don’t type anything secret.';
export interface Front { offer: CreditInfo; testnet: boolean; /** Answers come from the test model. */ test: boolean; proof?: { what: string; hash: string }[]; explorer: string; net: { state: string; direct: boolean }; busy?: boolean; onBegin: (b: Begin) => void }
export const Welcome = (p: Front) => useSigningIn() ? <SignIn {...p} /> : <Landing {...p} />;

/** Made up, with a real reason not to ask a chatbot. */
const PEOPLE = [
  { job: 'Journalist', who: 'Dana Reyes', paid: 'Visa ending 4417', from: 'Chicago', asks: 'A nurse sent me her hospital’s billing records. How do I check them without exposing her?' },
  { job: 'Researcher', who: 'Dr Samir Haddad', paid: 'University card ending 9023', from: 'Leeds', asks: 'I interview people who left extremist groups. What usually made them leave?' },
  { job: 'AI agent', who: 'Northwind’s agent', paid: 'Northwind’s API key', from: 'Northwind’s office', asks: 'We may buy a rival. What should we check first without letting anyone know?' },
];
const YOU = { who: 'Your name', paid: 'Your card', from: 'Your address' };
type Side = 'chatbot' | 'outis';
/** How long, in milliseconds: writing a name and a question, showing them, and one person in all. */
const WRITE = 1700, SHOW = 3700, TURN = 7800;
/** Everybody who asks, in a few of their languages. */
const GREETINGS = ['Hello', 'Hola', 'Bonjour', 'Sannu', 'Ciao', 'Hallo', 'Jambo', 'Olá', 'Hej', 'Salut', 'Ahoj', 'Merhaba'];
// The demo plays until someone touches it. It follows the clock and is kept outside the component, so that it goes on
// where it was after a visit to the sign-in page.
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const demo = { began: performance.now(), over: calm, still: calm, typed: PEOPLE[0]!.asks, side: (calm ? 'outis' : 'chatbot') as Side };
function scene() {
  if (demo.over || demo.still) return { text: demo.typed, at: demo.side, part: 1 };
  const t = performance.now() - demo.began, ms = t % TURN;
  return { text: PEOPLE[Math.floor(t / TURN) % PEOPLE.length]!.asks, at: (ms < SHOW ? 'chatbot' : 'outis') as Side, part: Math.min(1, ms / WRITE) };
}
function useDemo() {
  const [now, setNow] = useState(scene), playing = !demo.over && !demo.still;
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setNow((was) => { const is = scene(); return is.text === was.text && is.at === was.at && is.part === was.part ? was : is; }), 40);
    return () => clearInterval(t);
  }, [playing]);
  /** Someone takes over: everything is written out and stays as it is, apart from what they change. */
  const take = (v: { typed?: string; side?: Side } = {}) => { const is = scene(); Object.assign(demo, { typed: is.text, side: is.at, over: true }, v); setNow(scene()); };
  const pause = () => {
    if (demo.still) Object.assign(demo, { still: false, over: false, began: performance.now() - Math.max(0, PEOPLE.findIndex((x) => x.asks === demo.typed)) * TURN });
    else { take(); demo.still = true; }
    setNow({ ...scene() });
  };
  return { ...now, still: demo.still, take, pause };
}
function Landing({ offer, testnet, test, proof, explorer, net, busy, onBegin }: Front) {
  const { free, open, google } = offer, quick = google || open, how = useRef<HTMLElement>(null);
  const { text, at, part, still, take, pause } = useDemo(), [since] = useState(() => `${demo.began - performance.now()}ms`);
  return (
    <main className={`welcome${still ? ' still' : ''}`} style={{ '--since': since } as CSSProperties}>
      <section className="hero">
        <header><div className="brand"><Mark /><span>Outis</span>{testnet && <em>Testnet</em>}</div>
          <nav><button className="plain" onClick={() => how.current?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' })}>How it works</button><Theme /><button onClick={openSignIn}>Sign in</button></nav></header>
        <div className="stage">
          <div className="pitch">
            <div className={`cover ${at}`} aria-hidden="true" style={{ '--part': `${part * 100}%` } as CSSProperties}><Sticker name={(PEOPLE.find((x) => x.asks === text) ?? YOU).who} /><Sticker name="Nobody" /></div>
            <h1>Ask as nobody.</h1>
            <p className="lead">Private AI for questions that give you away: a reporter’s source, a sensitive study, a company’s next move.</p>
          </div>
          <div className="demo">
            <Ask text={text} part={part} onText={(typed) => take({ typed })} onTouch={() => { if (!demo.over) take(); }} ask={quick ? (q) => onBegin({ ask: q }) : undefined} open={open} busy={busy} />
            <Record text={text} part={part} at={at} onTurn={(side) => take({ side })} />
          </div>
        </div>
        <footer><span><Route net={net} /></span><button className="link" onClick={pause}>{still ? 'Play animation' : 'Pause animation'}</button></footer>
      </section>
      <section className="crowd">
        <p>This is all we can tell about who is asking.</p>
        <div aria-hidden="true">{[0, 1, 2].flatMap((n) => GREETINGS.map((g) => <Sticker key={g + n} name="Nobody" hello={g} />))}</div>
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

const soFar = (text: string, part: number) => text.slice(0, Math.ceil(text.length * part));
/** The same box as in the app. Whatever is in it can be asked at once. The box always holds the whole question, and the writing is drawn on
 * top, so nothing changes under the hands of somebody who touches it. */
function Ask({ text, part, onText, onTouch, ask, open, busy }: { text: string; /** How much of it is written so far. Asking always sends all of it. */ part: number; onText: (t: string) => void; onTouch: () => void; /** Missing if there is no free credit to ask with. */ ask?: (q: string) => void; open: boolean; busy?: boolean }) {
  const send = () => { if (!busy && text.trim()) ask ? ask(text) : openSignIn(); };
  return (
    <div className="ask">
      <div className="box">
        <span className={part < 1 ? 'write' : 'write done'}><textarea id="try" aria-label="Your question" placeholder="What would you never tell a chatbot?" value={text} rows={2} maxLength={400} spellCheck={false} onFocus={onTouch} onPointerDown={onTouch} onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          {part < 1 && <span aria-hidden="true">{soFar(text, part)}</span>}</span>
        <div><p className="note">{busy ? 'Opening your wallet…' : open ? 'Free, no account' : 'Nothing is sent until you press Ask'}</p><button className="primary" disabled={busy || !text.trim()} onClick={send}>Ask it as nobody</button></div>
      </div>
      <div className="who-asks" role="group" aria-label="Examples">{PEOPLE.map((x) => <button key={x.job} aria-pressed={text === x.asks} onClick={() => onText(x.asks)}>{x.job}</button>)}
        <button aria-pressed={!PEOPLE.some((x) => x.asks === text)} onClick={() => { onText(''); document.getElementById('try')?.focus(); }}>You</button></div>
    </div>
  );
}

/** What is on file afterwards: at a chatbot, and here. The question is really encrypted, with a throwaway key, to show what an outsider would hold. */
function Record({ text, part, at, onTurn }: { text: string; part: number; at: Side; onTurn: (v: Side) => void }) {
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
  const row = (label: string, seen: string, cover: string, code = false) => <div><dt>{label}</dt><dd><span aria-hidden={hidden}>{seen}</span><em className={code ? 'mono' : cover === 'Nobody' ? 'hand' : ''} aria-hidden={!hidden}>{cover}</em></dd></div>;
  return (
    <section className={`record ${at}`} aria-label="What stays on file">
      <header><h2>What stays on file</h2><div role="group" aria-label="With"><button aria-pressed={!hidden} onClick={() => onTurn('chatbot')}>A chatbot</button><button aria-pressed={hidden} onClick={() => onTurn('outis')}>Outis</button></div></header>
      <dl>{row('Who', who, 'Nobody')}{row('Paid with', paid, 'A proof that somebody paid')}{row('From', from, 'Somewhere in the mixnet')}{row('Asked', soFar(text, part) || 'Nothing yet', sealed, true)}</dl>
      {person && <p className="note">{person.who} is made up.</p>}
    </section>
  );
}
