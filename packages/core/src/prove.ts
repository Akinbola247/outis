// Groth16 proving and checking. Keys load from disk on a server and over HTTP in a browser.
import * as snarkjs from 'snarkjs';

export type Circuit = 'issue' | 'spend' | 'split' | 'exit';
export type Artifact = string | Uint8Array;
export interface Artifacts {
  wasm(c: Circuit): Promise<Artifact>;
  zkey(c: Circuit): Promise<Artifact>;
  vk(c: Circuit): Promise<object>;
}
export interface SolidityProof { a: [bigint, bigint]; b: [[bigint, bigint], [bigint, bigint]]; c: [bigint, bigint] }
export interface WireProof { a: string[]; b: string[][]; c: string[] }

export interface Prover { prove(c: Circuit, inputs: Record<string, bigint>): Promise<{ proof: WireProof; signals: bigint[] }> }

export function createProver(files: Artifacts): Prover {
  return {
    async prove(c, inputs) {
      const [wasm, zkey] = await Promise.all([files.wasm(c), files.zkey(c)]);
      const text = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v.toString()]));
      const { proof, publicSignals } = await snarkjs.groth16.fullProve(text, wasm, zkey);
      return {
        proof: { a: proof.pi_a.slice(0, 2), b: proof.pi_b.slice(0, 2), c: proof.pi_c.slice(0, 2) },
        signals: publicSignals.map(BigInt),
      };
    },
  };
}

const DECIMAL = /^\d{1,78}$/;
const pair = (v: unknown): v is string[] => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'string' && DECIMAL.test(x));
export function parseProof(v: unknown): WireProof {
  const p = v as WireProof;
  if (!p || !pair(p.a) || !pair(p.c) || !Array.isArray(p.b) || p.b.length !== 2 || !p.b.every(pair)) throw new Error('The proof is malformed.');
  return { a: p.a, b: p.b, c: p.c };
}
export async function checkProof(files: Artifacts, c: Circuit, signals: bigint[], p: WireProof): Promise<boolean> {
  try {
    return await snarkjs.groth16.verify(await files.vk(c), signals.map(String), {
      protocol: 'groth16', curve: 'bn128', pi_a: [...p.a, '1'], pi_b: [...p.b, ['1', '0']], pi_c: [...p.c, '1'],
    });
  } catch { return false; }
}
/** Solidity verifiers take the G2 coordinates in the opposite order. */
export const toSolidity = (p: WireProof): SolidityProof => ({
  a: [BigInt(p.a[0]!), BigInt(p.a[1]!)],
  b: [[BigInt(p.b[0]![1]!), BigInt(p.b[0]![0]!)], [BigInt(p.b[1]![1]!), BigInt(p.b[1]![0]!)]],
  c: [BigInt(p.c[0]!), BigInt(p.c[1]!)],
});
