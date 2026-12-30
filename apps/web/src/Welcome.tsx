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

// Kept outside the component, because the page is drawn again when the wallet has loaded.
let typed = 'Our client was fired after reporting the fraud. Can she still claim her bonus?';
function Landing({ offer, testnet, test, proof, explorer, net, busy, onBegin }: Front) {
  const { free, open, google } = offer, quick = google || open, how = useRef<HTMLElement>(null);
  const [text, setText] = useState(typed), [awake, setAwake] = useState(true);
  useEffect(() => { const t = setTimeout(() => setAwake(false), 900); return () => clearTimeout(t); }, []);
  return (
    <main className="welcome">
      <section className="hero">
        <header><div className="brand"><Eye /><span>Outis</span>{testnet && <em>Testnet</em>}</div>
          <nav><button className="plain" onClick={() => how.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>How it works</button><button onClick={openSignIn}>Sign in</button></nav></header>
        <div className="stage">
          <div className="pitch">
            <svg className={`lid${awake || !text ? ' open' : ''}`} viewBox="0 0 360 202" aria-hidden="true" fill="currentColor">
              <circle cx="180" cy="74" r="29" /><path className="upper" d="M10 74C90 180 270 180 350 74C268 140 92 140 10 74Z" /><path d="M10 74C90 180 270 180 350 74C268 140 92 140 10 74Z" />
              <g className="lashes"><path d="M174 164h12l5 36h-22zM103 153l-10-6-23 30 18 11zM257 153l10-6 23 30-18 11z" /></g></svg>
            <h1>Ask as nobody.</h1>
            <p className="lead">Private AI for the questions you can’t paste into a chatbot: client files, patient notes, unreleased code.</p>
          </div>
          <Demo text={text} onText={(t) => { typed = t; setText(t); }} ask={quick ? (q) => onBegin({ ask: q }) : undefined} open={open} busy={busy} />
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
        <h2>{quick && BigInt(free) > 0n ? `Your first ${usd(free)} is on us.` : 'Add a few dollars and ask.'}</h2>
        <button className="primary" onClick={openSignIn}>Get started</button>
      </section>
    </main>
  );
}

/** Seals whatever is typed with a throwaway key, to show what an outsider would hold. */
function Demo({ text, onText, ask, open, busy }: { text: string; onText: (t: string) => void; /** Missing if there is no free credit to ask with. */ ask?: (q: string) => void; open: boolean; busy?: boolean }) {
  const [sealed, setSealed] = useState('');
  useEffect(() => {
    let current = true;
    if (!text) return setSealed('');
    void (async () => {
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
      const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: crypto.getRandomValues(new Uint8Array(12)) }, key, new TextEncoder().encode(text));
      if (current) setSealed(Array.from(new Uint8Array(out), (b) => b.toString(16).padStart(2, '0')).join(''));
    })();
    return () => { current = false; };
  }, [text]);
  return (
    <section className="demo" aria-label="What each side learns">
      <label className="try">Type something you would never tell a chatbot
        <textarea value={text} rows={2} maxLength={220} onChange={(e) => onText(e.target.value)} spellCheck={false} /></label>
      <div className="records">
        <figure><figcaption>What a chatbot keeps</figcaption><dl><dt>Name</dt><dd>Dana Reyes</dd><dt>Paid with</dt><dd>Card ending 4417</dd><dt>Asked</dt><dd>{text || 'Nothing yet'}</dd></dl></figure>
        <figure className="sealed"><figcaption>What reaches Outis</figcaption><dl><dt>Name</dt><dd>Nobody</dd><dt>Paid with</dt><dd>A valid proof</dd><dt>Asked</dt><dd className={sealed ? 'mono' : ''}>{sealed || 'Nothing yet'}</dd></dl></figure>
      </div>
      <div className="demo-end">{ask ? <button className="primary" disabled={busy || !text.trim()} onClick={() => ask(text)}>Ask it as nobody</button> : <button className="primary" onClick={openSignIn}>Get started</button>}
        <p className="note">{busy ? 'One moment, opening your wallet…' : <>{open ? 'Free, no account. ' : ''}The person above is made up. Nothing you type leaves this page until you press Ask.</>}</p></div>
    </section>
  );
}
