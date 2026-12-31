// The one idea behind Outis: a question and the money that pays for it take different roads, and meet only as a proof.
// Used on the first screen, so it must not import any wallet code.
import { memo, useEffect, useState } from 'react';
import { clock, Icon, Mark, useNow } from './ui.tsx';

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

export type Leg = 'connect' | 'credit' | 'prepare' | 'answer' | 'check';
const TRIP = [['Your browser', 'laptop'], ['Nym mixnet', 'mix'], ['Outis', 'mark'], ['Machine', 'chip']] as const;
/** Which stops are lit, and which stretch is moving, at each stage of a question. */
const AT: Record<Leg, { lit: number; moving: number[]; back?: boolean }> = { connect: { lit: 1, moving: [0] }, credit: { lit: 3, moving: [0, 1] }, prepare: { lit: 1, moving: [] }, answer: { lit: 4, moving: [0, 1, 2] }, check: { lit: 4, moving: [0, 1, 2], back: true } };
const WHILE = ['Five nodes will carry your question. None of them knows both who you are and where it goes.', 'There is no shortcut: if the mixnet is down, Outis sends nothing.', 'This happens once per visit. Your next question skips it.'];
/** The wait, shown as the trip it is. */
export function Trip({ leg, since, step, attempt = 1, test }: { leg: Leg; since: number; step?: 'client' | 'route' | 'reply'; attempt?: number; test: boolean }) {
  const now = useNow(), [fact, setFact] = useState(0), { lit, moving, back } = AT[leg];
  useEffect(() => { const t = setInterval(() => setFact((f) => f + 1), 7000); return () => clearInterval(t); }, []);
  const say = { connect: step === 'reply' ? 'Waiting for the first reply through the mixnet' : step === 'route' ? 'Building a route through the mixnet' : 'Starting the mixnet client', credit: 'Adding your credit',
    prepare: test ? 'Writing the proof that pays for it' : 'Checking the machine, sealing your question and writing the proof', answer: 'On its way there and back', check: 'Checking the signature and the bill' }[leg];
  const more = { connect: attempt > 1 ? 'Volunteers run these nodes, and the first one was slow. Outis is trying another at the same time.' : WHILE[fact % WHILE.length]!, credit: 'We sign your credit now. What you spend later can’t be matched to it.', prepare: 'The proof says your balance covers this. It does not say whose balance it is.',
    answer: test ? 'We see a proof and a question, with no address and no name.' : 'We see a proof and sealed text, with no address and no name.', check: 'Your browser does this itself, so you don’t have to believe us.' }[leg];
  return (
    <div className={`trip${back ? ' back' : ''}`} role="status">
      <ol aria-hidden="true">{TRIP.map(([name, icon], i) => <li key={name} className={i < lit ? 'lit' : ''}><i>{icon === 'mark' ? <Mark size={24} /> : <Icon name={icon} />}</i><span>{name}</span>{i < 3 && <em className={moving.includes(i) ? 'moving' : ''} />}</li>)}</ol>
      <p><b>{say}</b><time>{clock(now - since)}</time></p><p className="note">{more}</p>
    </div>
  );
}
