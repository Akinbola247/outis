import '@fontsource-variable/schibsted-grotesk';
import './styles.css';
import { Buffer } from 'buffer';
import { createRoot } from 'react-dom/client';
import { handOver, onAnswer, readAnswer } from './google.ts';
import { Welcome, type Begin } from './Welcome.tsx';

const NONE = { free: '0', open: false, google: null, card: null };
globalThis.Buffer ??= Buffer as never; // the Privacy Pools SDK expects it
const root = createRoot(document.getElementById('root')!);
const message = (title: string, text: string) => root.render(<main className="broken"><h1>{title}</h1><p>{text}</p><p><a href="/">Open Outis here</a></p></main>);
/** For windows that did their job. They close themselves if the browser lets them. */
const finished = (title: string, text: string) => { message(title, text); window.close(); };

const answer = readAnswer(), back = location.hash.match(/^#(paid|unpaid)$/)?.[1];
if (back) finished(back === 'paid' ? 'Paid' : 'Not paid', back === 'paid' ? 'Close this tab and go back to Outis. Your balance is on its way.' : 'You were not charged. Close this tab to go back to Outis.');
else if (answer && await handOver(answer)) finished('Signed in', 'Close this window to go back to Outis.');
else try {
  const config = await (await fetch('/config.json')).json();
  const link = location.hash.match(/^#allowance=([\w-]+)$/)?.[1];
  const invite = link ? JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(link.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0)))) : undefined;
  // The wallet is large. Someone new sees the first screen at once, and what they click there is remembered until it has loaded.
  let first: Begin | undefined;
  const early = () => root.render(<Welcome offer={config.credit ?? NONE} testnet={config.chainId === 97} net={{ state: 'connecting', direct: false }} busy={!!first} onBegin={(b) => { first = b; early(); }} />);
  if (!invite && !answer && localStorage.getItem(`outis/${config.vault}/purse`) === null) early();
  const [{ App }, { Engine }] = await Promise.all([import('./App.tsx'), import('./engine.ts')]);
  const engine = new Engine(config, invite);
  if (answer) engine.credits.answer(answer);
  onAnswer(engine.credits.answer);
  root.render(<App engine={engine} first={first} />);
} catch (e) { message('Outis could not start', e instanceof Error ? e.message : String(e)); }
