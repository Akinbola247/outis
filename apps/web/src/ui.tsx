// Small shared parts.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Engine } from './engine.ts';
import { setDark, useDark } from './theme.ts';

export function Dialog({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open) ref.current?.showModal(); else ref.current?.close(); }, [open]);
  return <dialog ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}><div>
    <header><h2>{title}</h2><button className="icon-only" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>{open && children}</div></dialog>;
}
export function Copy({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  const go = () => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); });
  return label ? <button className="link" onClick={go}>{done ? 'Copied' : label}</button> : <div className="copy"><code>{text}</code><button onClick={go}>{done ? 'Copied' : 'Copy'}</button></div>;
}
/** The current time, once a second. */
export function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}
/** Runs a slow action and keeps track of whether it is busy or failed. */
export function useAction(explain: (e: unknown) => string) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError(explain(e)); } finally { setBusy(false); } };
  return { busy, error, run, setError };
}
export const Failed = ({ children }: { children?: ReactNode }) => (children ? <p className="failed" role="alert">{children}</p> : null);
export const Tx = ({ engine, hash, children }: { engine: Engine; hash: string; children: ReactNode }) => <a href={`${engine.config.explorer}/tx/${hash}`} target="_blank" rel="noreferrer">{children}</a>;
/** The mark: a name sticker with nothing on it. */
export const Mark = ({ size = 38 }: { size?: number }) => <svg className="mark" viewBox="-1 -1 38 32" width={size} height={size * 32 / 38} aria-hidden="true"><path transform="rotate(-6 18 15)" fill="currentColor" fillRule="evenodd" d="M6 1h24a5 5 0 0 1 5 5v18a5 5 0 0 1-5 5H6a5 5 0 0 1-5-5V6a5 5 0 0 1 5-5ZM4.500 11.500v12.500h27v-12.500Z" /></svg>;
/** The sticker the product is named after: Odysseus told the Cyclops that his name was Outis, which is Greek for nobody. */
export const Sticker = ({ name, hello = 'Hello', small = 'my name is' }: { name: string; hello?: string; small?: string }) => <span className="sticker" style={{ '--n': Math.max(5.6, name.length), '--h': Math.max(5, hello.length) } as CSSProperties}><b>{hello}</b><small>{small}</small><i>{name}</i></span>;
const PATHS = {
  sun: 'M10 13.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM10 2v1.800M10 16.200V18M2 10h1.800M16.200 10H18M4.300 4.300l1.300 1.300M14.400 14.400l1.300 1.300M4.300 15.700l1.300-1.300M14.400 5.600l1.300-1.300', moon: 'M16.500 11.800A7 7 0 0 1 8.200 3.500a7 7 0 1 0 8.300 8.300Z',
  plus: 'M10 4v12M4 10h12', menu: 'M3 6h14M3 10h14M3 14h14', more: 'm7 8 3-3 3 3m-6 4 3 3 3-3', close: 'M5.500 5.500l9 9m0-9-9 9', out: 'M8 4H4.500v12H8m4.500-9.500L16 10l-3.500 3.500M16 10H8',
  wallet: 'M3.500 6.500h13v9.500h-13zm0 0 9.500-3v3m0 4.700h.6', shield: 'm10 2.500 6 2.300v4.700c0 3.800-2.400 6.500-6 8-3.600-1.500-6-4.200-6-8V4.800z',
  team: 'M7.500 9a2.700 2.700 0 1 0 0-5.400 2.700 2.700 0 0 0 0 5.400ZM2.500 16c.3-2.800 2.200-4.400 5-4.400s4.700 1.600 5 4.400M13 3.900a2.600 2.600 0 0 1 0 4.900m1.600 3c1.700.6 2.700 2 2.900 4.200',
  clause: 'M5 2.500h7l3.500 3.500v11.500H5zM8 9h4.500M8 12.500h4.500', notes: 'M4 5h12M4 9h12M4 13h7', code: 'm7 6-4 4 4 4m6-8 4 4-4 4',
  laptop: 'M4.500 4.500h11v8h-11zM2.500 15.500h15', mix: 'M3 6h2.500l8 8H17M3 14h2.500l2.300-2.300M11.200 8.300 13.500 6H17m-2-2 2 2-2 2m0 4 2 2-2 2', chip: 'M6 6h8v8H6zM8.500 3v3m3-3v3m-3 8v3m3-3v3M3 8.500h3m-3 3h3m8-3h3m-3 3h3',
  pool: 'M3 7c1.800-1.600 3-1.600 4.700 0s2.900 1.600 4.600 0 2.900-1.600 4.700 0M3 12.500c1.800-1.600 3-1.600 4.700 0s2.900 1.600 4.600 0 2.900-1.600 4.700 0', vault: 'M3.500 4h13v11.500h-13zM10 12.300a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5ZM6 15.500V17m8-1.500V17', check: 'm4.500 10.500 3.500 3.500 7.500-8',
};
export const Icon = ({ name }: { name: keyof typeof PATHS }) => <svg className="icon" viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>;
export const Theme = () => { const dark = useDark(), name = `Switch to ${dark ? 'light' : 'dark'} mode`; return <button className="icon-only theme" aria-label={name} title={name} onClick={() => setDark(!dark)}><Icon name={dark ? 'sun' : 'moon'} /></button>; };
export const Dot = ({ state, direct }: { state: string; direct: boolean }) => <i className={`dot ${direct ? 'failed' : state}`} />;
export const Google = () => <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" /><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" /><path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z" /><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" /></svg>;
export const day = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
export const duration = (s: number) => (s >= 7200 ? count(Math.round(s / 3600), 'hour') : s >= 60 ? count(Math.ceil(s / 60), 'minute') : count(Math.max(0, Math.round(s)), 'second'));
export const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
