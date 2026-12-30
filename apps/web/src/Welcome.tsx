// The first screen: sign in on one side, and what Outis does to a question on the other. It shows before the wallet code
// has loaded, so it must not import any of it.
import { useEffect, useState } from 'react';
import type { CreditInfo } from '@outis/core';
import { usd } from './format.ts';
import { Dot, Eye, Google } from './ui.tsx';

/** How someone chose to begin. A file is a backup to restore. */
export type Begin = 'google' | 'free' | 'card' | 'crypto' | File;
export function Welcome({ offer, testnet, net, busy, onBegin }: { offer: CreditInfo; testnet: boolean; net: { state: string; direct: boolean }; busy?: boolean; onBegin: (b: Begin) => void }) {
  const { free, open, google, card } = offer, quick = google || open;
  return (
    <main className="welcome">
      <section className="signin">
        <header className="brand"><Eye /><span>Outis</span>{testnet && <em>Testnet</em>}</header>
        <div>
          <h1>Ask as nobody.</h1>
          <p className="lead">Private AI for the questions you can’t paste into a chatbot: client files, patient notes, unreleased code.</p>
          <div className="ways" aria-busy={busy}>
            {google && <button className="google" disabled={busy} onClick={() => onBegin('google')}><Google />Continue with Google</button>}
            {open && <button className={google ? '' : 'primary'} disabled={busy} onClick={() => onBegin('free')}>Start free, no account</button>}
            {!quick && card && <button className="primary" disabled={busy} onClick={() => onBegin('card')}>Pay by card</button>}
            {!quick && <button className={card ? '' : 'primary'} disabled={busy} onClick={() => onBegin('crypto')}>Pay with crypto</button>}
          </div>
          <p className="note">{busy ? 'One moment, opening your wallet…' : <>{quick && BigInt(free) > 0n && `You start with ${usd(free)} of free credit. `}{google ? 'Google confirms that you are one person. We don’t ask it for your name or email address.' : 'No name, no email address, no card on file.'}</>}</p>
          <p className="note others">{quick && <>{card && <><button className="link" onClick={() => onBegin('card')}>Pay by card</button></>}<button className="link" onClick={() => onBegin('crypto')}>Pay with crypto</button></>}
            <label className="link">Open a backup file<input type="file" accept="application/json" onChange={(e) => { const f = e.target.files![0]; if (f) onBegin(f); e.target.value = ''; }} /></label></p>
        </div>
        <footer><Dot {...net} />{net.direct ? 'Direct connection. Not private.' : net.state === 'ready' ? 'Connected through the Nym mixnet' : net.state === 'failed' ? 'The mixnet is not answering' : 'Connecting to the mixnet in the background'}</footer>
      </section>
      <Demo />
      <section className="facts">
        <h2>Why not use the chatbot you already have?</h2>
        <dl>
          <div><dt>It knows who asked</dt><dd>A chatbot account ties every question to your name, card and address. Outis gets a proof that somebody paid, and can’t tell who.</dd></div>
          <div><dt>It can read what you asked</dt><dd>Here, your question is encrypted to attested hardware before it leaves the browser. We carry it and can’t open it.</dd></div>
          <div><dt>You take its word for it</dt><dd>Every Outis answer comes with a receipt signed by the machine that ran it. Your browser checks it, down to the price.</dd></div>
        </dl>
      </section>
    </main>
  );
}

// Kept outside the component, because the page is drawn again when the wallet has loaded.
let typed = 'Our client was fired after reporting the fraud. Can she still claim her bonus?';
/** Seals whatever is typed with a throwaway key, to show what an outsider would hold. The eye shuts once there is something to see. */
function Demo() {
  const [text, setText] = useState(typed), [sealed, setSealed] = useState(''), [awake, setAwake] = useState(true);
  useEffect(() => { const t = setTimeout(() => setAwake(false), 900); return () => clearTimeout(t); }, []);
  useEffect(() => {
    let current = true; typed = text;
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
      <svg className={`lid${awake || !text ? ' open' : ''}`} viewBox="0 0 360 190" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="13" strokeLinecap="round">
        <circle cx="180" cy="80" r="27" fill="currentColor" stroke="none" /><path className="upper" d="M22 80C90 172 270 172 338 80" /><path d="M22 80C90 172 270 172 338 80" />
        <g className="lashes"><path d="M180 150v30M100 136l-20 28M260 136l20 28" /></g></svg>
      <label className="try">Type something you would never tell a chatbot
        <textarea value={text} rows={2} maxLength={220} onChange={(e) => setText(e.target.value)} spellCheck={false} /></label>
      <div className="records">
        <figure><figcaption>What a chatbot keeps</figcaption><dl><dt>Name</dt><dd>Dana Reyes</dd><dt>Paid with</dt><dd>Card ending 4417</dd><dt>Asked</dt><dd>{text || 'Nothing yet'}</dd></dl></figure>
        <figure className="sealed"><figcaption>What reaches Outis</figcaption><dl><dt>Name</dt><dd>Nobody</dd><dt>Paid with</dt><dd>A valid proof</dd><dt>Asked</dt><dd className={sealed ? 'mono' : ''}>{sealed || 'Nothing yet'}</dd></dl></figure>
      </div>
      <p className="note">An example with a made-up person. What you type in this box stays on this page.</p>
    </section>
  );
}
