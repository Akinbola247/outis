#!/usr/bin/env bash
# Compiles the circuits, makes the proving keys, and writes the Solidity verifiers.
# Phase 1 is the public Perpetual Powers of Tau. Phase 2 here has ONE contributor:
# fine for testnet, replace with a multi-party ceremony before holding real money (docs/MAINNET.md).
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p build keys
sj() { node node_modules/snarkjs/build/cli.cjs "$@"; }
PTAU=build/pot14.ptau
if [ ! -s $PTAU ]; then curl -fsSL --max-time 90 -o $PTAU https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/ppot_0080_14.ptau; fi
node src/generate.mjs
rm -rf build/include && mkdir -p build/include && cp -RL node_modules/circomlib build/include/circomlib   # circom2 cannot follow pnpm's symlinks
one() {
  c=$1; # unchanged circuits keep their keys, because deployed verifiers depend on them
  if [ -z "${FORCE:-}" ] && [ keys/$c.zkey -nt src/$c.circom ] && [ keys/$c.zkey -nt src/note.circom ]; then echo "$c up to date"; return; fi
  N="$(tr '[:lower:]' '[:upper:]' <<<"${c:0:1}")${c:1}"
  node node_modules/circom2/cli.js src/$c.circom --r1cs --wasm --O2 -l build/include -l src -o build >build/$c.log
  sj groth16 setup build/$c.r1cs $PTAU build/$c.0.zkey >>build/$c.log
  sj zkey contribute build/$c.0.zkey keys/$c.zkey --name=outis-testnet -e="$(openssl rand -hex 64)" >>build/$c.log
  sj zkey verify build/$c.r1cs $PTAU keys/$c.zkey >>build/$c.log
  sj zkey export verificationkey keys/$c.zkey keys/$c.vk.json >>build/$c.log
  sj zkey export solidityverifier keys/$c.zkey build/$c.sol >>build/$c.log
  sed "s/contract Groth16Verifier/contract ${N}Verifier/" build/$c.sol >../contracts/src/verifiers/${N}Verifier.sol
  cp build/${c}_js/$c.wasm keys/$c.wasm
  echo "$c $(grep -o 'non-linear constraints: [0-9]*' build/$c.log | head -1) $(grep -o 'ZKey Ok!' build/$c.log)"
}
if [ $# -gt 0 ]; then one "$1"; else for c in issue spend split exit; do one $c & done; wait; fi
(cd keys && shasum -a 256 *.zkey *.wasm *.vk.json > SHA256SUMS)
