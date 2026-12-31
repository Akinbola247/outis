// The one idea behind Outis: a question and the money that pays for it take different roads, and meet only as a proof.
// Used on the first screen, so it must not import any wallet code.
import { memo, useState } from 'react';
import { Icon, Mark } from './ui.tsx';

type Stop = 'you' | 'nym' | 'outis' | 'machine' | 'wallet' | 'pool' | 'vault';
const STOPS: { id: Stop; name: string; about: string; icon: Parameters<typeof Icon>[0]['name'] | 'mark' }[] = [
  { id: 'you', name: 'Your browser', about: 'Seals the question', icon: 'laptop' }, { id: 'nym', name: 'Nym mixnet', about: 'Hides your address', icon: 'mix' },
  { id: 'outis', name: 'Outis', about: 'Checks the proof', icon: 'mark' }, { id: 'machine', name: 'Sealed machine', about: 'Answers and signs', icon: 'chip' },
  { id: 'wallet', name: 'Your wallet', about: 'BNB or shielded ZEC', icon: 'wallet' }, { id: 'pool', name: 'Privacy Pools', about: 'Breaks the link', icon: 'pool' }, { id: 'vault', name: 'Vault on BNB Chain', about: 'Holds the deposit', icon: 'vault' },
];
const learns = (test: boolean): Record<Stop, [string, string]> => ({
  you: ['Everything. Your keys, balance and chats stay here.', 'Nothing is kept from you. Clear this browser without a backup and it is gone.'],
  nym: ['The first node sees your address and sealed packets, all the same size.', 'Where they are going, what is in them, or which answer is yours.'],
  outis: ['That someone with a valid balance asked something, which model, and how long it was. Questions asked in one visit can look related.', test ? 'Your address, or which balance paid. In this demo we could read the question, because the test model has no sealed machine.' : 'What you asked, your address, or which balance paid.'],
  machine: test ? ['In this demo, a stand-in on our own server answers, and says so. With real models, only attested hardware can open the question.', 'Who you are. All it gets is a question.'] : ['The question. It is opened only inside hardware that proves what it runs and signs each answer.', 'Who you are. All it gets is a question.'],
  wallet: ['That you sent money, and to which address.', 'What you asked, or when. Your questions never go near your wallet.'],
  pool: ['That a deposit came in, and that later some deposit paid a new address.', 'Which deposit it was. A zero-knowledge proof only says it was one of them.'],
  vault: ['Deposits and withdrawals, in public, for anyone to check.', 'Any question, or that one was asked. Spending never touches the chain.'],
});
/** Seven stops on two roads. Choosing one shows what it learns. */
export const Paths = memo(function Paths({ test }: { test: boolean }) {
  const [at, setAt] = useState<Stop>('outis'), [knows, never] = learns(test)[at], stop = STOPS.find((s) => s.id === at)!;
  return (
    <div className="paths">
      <div className="roads" role="group" aria-label="Stops on the way">
        <p className="road q">The question</p><p className="road m">The money</p>
        {STOPS.map((s) => <button key={s.id} className={`stop ${s.id}`} aria-pressed={at === s.id} onClick={() => setAt(s.id)}>{s.icon === 'mark' ? <Mark size={26} /> : <Icon name={s.icon} />}<span><b>{s.name}</b><small>{s.about}</small></span></button>)}
        <i className="wire q1" /><i className="wire q2" /><i className="wire q3" /><i className="wire m1" /><i className="wire m2" /><p className="meet"><span>Only a proof crosses: “this balance is real and unspent”</span></p>
      </div>
      <dl className="learns" aria-live="polite"><div><dt>{stop.name} learns</dt><dd>{knows}</dd></div>
        <div><dt>{at === 'you' ? 'Worth knowing' : 'It never learns'}</dt><dd>{never}</dd></div></dl>
    </div>
  );
});
