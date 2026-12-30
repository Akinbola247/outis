#!/usr/bin/env bash
# The verifier contracts are Git LFS pointers. Fetch only those, and check each against its pointer hash.
# Usage: verifiers.sh <repo dir> <commit>        (calls itself with a third argument for one file)
set -euo pipefail
DIR=$1; COMMIT=$2; F=${3:-}
if [ -z "$F" ]; then
  find "$DIR/packages/circuits/build" -name groth16_verifier.sol -print0 | xargs -0 -P 8 -n 1 bash "$0" "$DIR" "$COMMIT"
  exit
fi
want=$(sed -n 's/^oid sha256://p' "$F" | head -1); [ -n "$want" ] || exit 0
curl -fsSL --retry 3 --max-time 60 -o "$F.tmp" "https://media.githubusercontent.com/media/0xbow-io/privacy-pools-v2-monorepo/$COMMIT/${F#$DIR/}"
[ "$(shasum -a 256 "$F.tmp" | cut -d' ' -f1)" = "$want" ] || { echo "$F does not match its hash"; exit 1; }
mv "$F.tmp" "$F"
