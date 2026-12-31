import { expect, test } from 'vitest';
import { whatWasSent } from '../src/ai.ts';

test('says whether a question left as readable text', () => {
  const asked = 'Can she still claim "her" bonus?', body = (content: string) => JSON.stringify({ model: 'm', messages: [{ role: 'user', content }] });
  expect(whatWasSent(body(asked), '1', asked)).toMatchObject({ readable: true, question: asked, nullifier: '1' });
  expect(whatWasSent(body('04ab'.repeat(80)), '1', asked)).toMatchObject({ readable: false, question: '04ab'.repeat(40) });
  expect(whatWasSent(JSON.stringify({ model: 'm', extra: asked, messages: [{ content: '04ab' }] }), '1', asked).readable).toBe(true); // leaked somewhere else
  expect(whatWasSent('{"model":"m","sealed":"04ab"}', '1', asked).readable).toBe(false);
  expect(whatWasSent('{"model":"m","encrypted_request":"81f7"}', '1', asked)).toMatchObject({ readable: false, question: '81f7' });
});
