// Everything that is on its way, always in view and never in the way.
import { usd, type Engine, type Funding, type Step, type Via } from './engine.ts';
import { clock, duration, useNow } from './ui.tsx';

export const STEPS: Record<Step, string> = { send: 'Waiting for your BNB', link: 'Waiting for somebody to pay', gift: 'Paying them inside the pool', zec: 'Waiting for your ZEC', credit: 'Depositing dollars for you', pool: 'Depositing into Privacy Pools', approval: 'Waiting for the pool to approve it',
  withdraw: 'Withdrawing to a fresh address', deposit: 'Swapping to dollars and depositing', claim: 'Getting the balance signed', done: 'Done' };
export const PLAN: Record<Via, Step[]> = { pool: ['send', 'pool', 'approval', 'withdraw', 'deposit', 'claim'], straight: ['send', 'deposit', 'claim'], zec: ['zec', 'credit', 'claim'], asked: ['link', 'withdraw', 'deposit', 'claim'], pay: ['send', 'pool', 'approval', 'gift'] };
/** Seconds each step took in runs through the mixnet on testnet. The official pool checks deposits itself, which can take up to an hour. */
const USUAL: Partial<Record<Step, number>> = { pool: 75, approval: 75, withdraw: 200, deposit: 30, claim: 35, credit: 60, gift: 90 };
const usual = (e: Engine, s: Step) => (s === 'approval' && e.config.pool?.official ? 3600 : USUAL[s] ?? 0);
export function left(e: Engine, f: Funding, now: number): number {
  const rest = PLAN[f.via].slice(PLAN[f.via].indexOf(f.step) + 1).reduce((t, s) => t + usual(e, s), 0);
  return rest + Math.max(0, usual(e, f.step) - (now - (f.since ?? now)) / 1000);
}

export const doing = (f: Funding) => (f.via === 'pay' ? `Paying ${usd(f.amount)} for somebody` : `Adding ${usd(f.amount)}`);
/** `quiet` when the conversation itself already says what it is waiting for. */
export function Progress({ engine, net, quiet, onOpen }: { engine: Engine; net: string; quiet: boolean; onOpen: () => void }) {
  const now = useNow(), s = engine.state, f = s.funding, free = quiet && !s.free?.error ? null : s.free, cards = s.cards.filter((c) => c.since && !c.hidden);
  if (!f && !free && !cards.length && !s.notice && !s.offered) return null;
  const mine = f && !f.practice && (f.step === 'send' || f.step === 'zec' || f.step === 'link'), plan = f ? PLAN[f.via] : [], at = f ? plan.indexOf(f.step) : 0;
  return (
    <ul className="progress" aria-live="polite">
      {s.notice && <li><p>{s.notice}</p><button className="link" onClick={() => engine.update((x) => { x.notice = undefined; })}>Dismiss</button></li>}
      {s.offered && !s.offered.backup && <li><p>This Google account already had its free credit. Add funds to go on.</p><button className="link" onClick={() => { engine.update((x) => { x.offered = undefined; }); onOpen(); }}>Add funds</button></li>}
      {free && <li className={free.error ? 'bad' : ''}>
        <p>{free.error ?? (free.step === 'google' ? 'Finish signing in with Google in the other window.' : net === 'ready' ? free.token ? 'Signing you in…' : `Adding your ${usd(free.amount)} credit…` : free.token ? 'Connecting to the mixnet, then you are signed in. You can type already.' : 'Connecting to the mixnet, then your credit arrives. You can type already.')}</p>
        {free.error ? <button className="link" onClick={() => void engine.credits.run()}>Try again</button> : free.step === 'google'
          ? <><button className="link" onClick={() => engine.credits.signIn()}>Open it again</button><button className="link" onClick={() => engine.credits.cancel()}>Cancel</button></> : <span>{clock(now - free.since)}</span>}
      </li>}
      {cards.map((c) => <li key={c.id}><p>Waiting for your {usd(c.amount)} card payment</p><a href={c.url} target="_blank" rel="noreferrer">Open it again</a><button className="link" onClick={() => engine.credits.hide(c.id)}>Hide</button></li>)}
      {f && <li className={f.error ? 'bad' : ''}>
        <p>{f.error ? `${doing(f)} stopped at “${STEPS[f.step]}”. Nothing is lost.` : <>{doing(f)}: {net === 'connecting' && !mine ? 'connecting to the mixnet again, then ' : ''}{f.step === 'send' && f.practice ? 'getting test BNB' : STEPS[f.step][0]!.toLowerCase() + STEPS[f.step].slice(1)}</>}
          {!f.error && !mine && <small> Step {at + 1} of {plan.length}, {clock(now - (f.since ?? now))}. {left(engine, f, now) > 5 ? `Usually about ${duration(left(engine, f, now))} more.` : 'Almost there.'} You can keep asking.</small>}</p>
        <button className="link" onClick={onOpen}>{f.error ? 'Look' : 'Details'}</button>
        <div className="track"><i style={{ width: `${(100 * at) / plan.length}%` }} /></div>
      </li>}
    </ul>
  );
}
