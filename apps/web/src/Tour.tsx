// The whole product in five steps, ticked off as they really happen.
import type { Engine } from './engine.ts';
import { Icon } from './ui.tsx';

export function Tour({ engine, go, onFund }: { engine: Engine; go: (v: 'chat' | 'team' | 'balance' | 'privacy') => void; onFund: () => void }) {
  const s = engine.state, funded = s.purses.some((p) => p.expiry > 0) || s.exits.length > 0;
  const steps: [string, boolean, () => void][] = [
    ['Ask something as nobody', s.chats.some((c) => c.turns.some((t) => t.receipt)), () => go('chat')],
    ['Test it yourself', !!s.tour?.checked, () => go('privacy')],
    ['Fund it privately', !!s.tour?.private, onFund],
    ['Give someone an Allowance', s.allowances.length > 0, () => go('team')],
    ['Walk away with the rest', s.exits.length > 0, () => (funded ? go('balance') : onFund())],
  ];
  const done = steps.filter((x) => x[1]).length, next = steps.findIndex((x) => !x[1]);
  if (s.tour?.hidden || (!s.purses.length && !s.chats.length && !funded)) return null;
  return (
    <details className="tour" open>
      <summary><b>{done === steps.length ? 'You have seen it all' : 'Get started'}</b><span>{done} of {steps.length}</span></summary>
      <ol>{steps.map(([name, ok, f], i) => <li key={name} className={ok ? 'done' : i === next ? 'next' : ''}><button onClick={f}><i>{ok && <Icon name="check" />}</i>{name}</button></li>)}</ol>
      <button className="link" onClick={() => engine.update((x) => { x.tour = { ...x.tour, hidden: true }; })}>Hide this</button>
    </details>
  );
}
