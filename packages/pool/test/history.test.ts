import { custom, createPublicClient, toHex, type Hex } from 'viem';
import { expect, test } from 'vitest';
import { withHistory, type RawLog } from '../src/history.ts';

const A = `0x${'a1'.repeat(20)}` as Hex, B = `0x${'b2'.repeat(20)}` as Hex, T = (n: number) => toHex(n, { size: 32 });
const log = (block: number, address: Hex, topics: Hex[]): RawLog => ({ address, topics, data: '0x', blockNumber: toHex(block), blockHash: T(block), logIndex: '0x0', transactionHash: T(block), transactionIndex: '0x0', removed: false });
const chain = [log(10, A, [T(1)]), log(20, B, [T(1), T(7)]), log(30, A, [T(2), T(7)]), log(105, A, [T(1)])];
function setup(load: () => RawLog[] = () => chain.slice(0, 3)) {
  const asked: string[] = [];
  const rpc = custom({ request: async ({ method, params }: any) => { asked.push(`${method} ${params?.[0]?.fromBlock ? Number(params[0].fromBlock) : ''}`.trim()); return method === 'eth_getLogs' ? chain.filter((l) => Number(l.blockNumber) >= Number(params[0].fromBlock)) : '0x1'; } });
  const c = createPublicClient({ transport: withHistory(rpc, async () => ({ to: toHex(100), logs: load() })) });
  return { asked, get: async (f: object) => (await c.request({ method: 'eth_getLogs', params: [f] } as any) as RawLog[]).map((l) => Number(l.blockNumber)), c };
}
test('old events come from the kept list, with the same filters a server applies', async () => {
  const { asked, get } = setup();
  expect(await get({ fromBlock: toHex(0), toBlock: toHex(50) })).toEqual([10, 20, 30]);
  expect(await get({ fromBlock: toHex(11), toBlock: toHex(29) })).toEqual([20]);
  expect(await get({ address: A.toUpperCase().replace('0X', '0x'), fromBlock: toHex(0), toBlock: toHex(50) })).toEqual([10, 30]);
  expect(await get({ topics: [[T(1), T(2)], T(7)], fromBlock: toHex(0), toBlock: toHex(50) })).toEqual([20, 30]);
  expect(await get({ topics: [null, null], fromBlock: toHex(0), toBlock: toHex(50) })).toEqual([20, 30]); // too few topics never match
  expect(asked).toEqual([]);
});
test('only the newest blocks are asked from the chain', async () => {
  const { asked, get, c } = setup();
  expect(await get({ fromBlock: toHex(0), toBlock: 'latest' })).toEqual([10, 20, 30, 105]);
  expect(await get({ fromBlock: toHex(103), toBlock: toHex(110) })).toEqual([105]);
  await c.request({ method: 'eth_blockNumber' });
  expect(asked).toEqual(['eth_getLogs 101', 'eth_getLogs 103', 'eth_blockNumber']);
});
test('without the list, everything goes to the chain', async () => {
  const { asked, get } = setup(() => { throw new Error('offline'); });
  expect(await get({ fromBlock: toHex(0), toBlock: toHex(50) })).toHaveLength(4);
  expect(asked).toEqual(['eth_getLogs 0']);
});
