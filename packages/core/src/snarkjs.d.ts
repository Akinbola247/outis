declare module 'snarkjs' {
  export const groth16: {
    fullProve(input: object, wasm: string | Uint8Array, zkey: string | Uint8Array): Promise<{ proof: { pi_a: string[]; pi_b: string[][]; pi_c: string[] }; publicSignals: string[] }>;
    verify(vk: object, signals: string[], proof: object): Promise<boolean>;
  };
}
declare module 'circomlibjs';
