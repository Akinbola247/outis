// The sign-in page, on its own address so that the back button and a bookmark work. Like the landing page, it shows before
// the wallet code has loaded, so it must not import any of it.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { CreditInfo } from '@outis/core';
import { usd } from './format.ts';
import { Dot, Google, Mark, Sticker, Theme } from './ui.tsx';
import type { Begin } from './Welcome.tsx';

const HASH = '#sign-in';
const watch = (f: () => void) => { addEventListener('popstate', f); return () => removeEventListener('popstate', f); };
export const useSigningIn = () => useSyncExternalStore(watch, () => location.hash === HASH);
export const openSignIn = () => { location.hash = HASH; };
/** Back to a clean address without loading the page again, which would drop the mixnet connection. */
export function closeSignIn(how: 'pushState' | 'replaceState' = 'pushState') {
  if (location.hash !== HASH) return;
  history[how](null, '', location.pathname); dispatchEvent(new PopStateEvent('popstate'));
}

export function SignIn({ offer, testnet, net, busy, onBegin }: { offer: CreditInfo; testnet: boolean; net: { state: string; direct: boolean }; busy?: boolean; onBegin: (b: Begin) => void }) {
  const { free, open, google, card } = offer, quick = google || open, gift = quick && BigInt(free) > 0n ? usd(free) : '', title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { const was = document.title; document.title = 'Sign in to Outis'; scrollTo(0, 0); title.current?.focus(); return () => { document.title = was; }; }, []);
  return (
    <main className="door">
      <header><button className="brand" aria-label="Outis, back to the front page" onClick={() => closeSignIn()}><Mark /><span>Outis</span>{testnet && <em>Testnet</em>}</button><Theme /></header>
      <div className="blank" aria-hidden="true"><Sticker name="" /></div>
      <div className="in">
        <h1 ref={title} tabIndex={-1}>Come in, nobody.</h1>
        <p className="lead">{google ? `Sign in to pick up where you left off${gift && ', or start free'}.` : gift ? 'Your first questions are free.' : 'Load a balance, then ask.'}</p>
        <div className="ways" aria-busy={busy}>
          {google && <button className="google" disabled={busy} onClick={() => onBegin('google')}><Google />Continue with Google</button>}
          {open && <button className={google ? '' : 'primary'} disabled={busy} onClick={() => onBegin('free')}>Start free, no account</button>}
          {!quick && card && <button className="primary" disabled={busy} onClick={() => onBegin('card')}>Pay by card</button>}
          {!quick && <button className={card ? '' : 'primary'} disabled={busy} onClick={() => onBegin('crypto')}>Pay with crypto</button>}
        </div>
        <p className="note">{busy ? 'One moment, opening your wallet…' : google ? 'Google tells us that you are one person. We don’t ask it for your name or email address.' : 'No name, no email address, no card on file.'}</p>
        <div className="others"><h2>Other ways in</h2>
          {quick && card && <button className="link" disabled={busy} onClick={() => onBegin('card')}>Pay by card</button>}
          {quick && <button className="link" disabled={busy} onClick={() => onBegin('crypto')}>Pay with crypto</button>}
          <label className="link">Open a backup file<input type="file" accept="application/json" onChange={(e) => { const f = e.target.files![0]; if (f) onBegin(f); e.target.value = ''; }} /></label></div>
      </div>
      <footer><Route net={net} /></footer>
    </main>
  );
}
/** How this page is connected right now. */
export const Route = ({ net }: { net: { state: string; direct: boolean } }) => <><Dot {...net} />{net.direct ? 'Direct connection. Not private.' : net.state === 'ready' ? 'Connected through the Nym mixnet' : net.state === 'failed' ? 'The mixnet is not answering' : net.state === 'resting' ? 'Mixnet at rest. It reconnects when you type' : 'Connecting to the mixnet in the background'}</>;
