#!/usr/bin/env bash
# Fetches and builds 0xbow's Privacy Pools v2 at a pinned commit, for our TESTNET copy only.
# Their contracts are BUSL-1.1: non-production use is allowed, production use is not. Their code stays in
# vendor/ (gitignored) and is never part of this repository. Mainnet uses 0xbow's own deployment.
# RELAYER_ONLY=1 skips the contracts, for a server that only runs the relayer.
set -euo pipefail
cd "$(dirname "$0")/../.."
COMMIT=61fac03acd1fc306164ddc234f7fac4147d04493; DIR=vendor/privacy-pools
if [ ! -d $DIR ]; then
  git init -q $DIR
  git -C $DIR fetch -q --depth 1 https://github.com/0xbow-io/privacy-pools-v2-monorepo.git $COMMIT
  git -C $DIR checkout -q FETCH_HEAD
fi
[ "$(git -C $DIR rev-parse HEAD)" = $COMMIT ] || { echo "vendor/privacy-pools is not at $COMMIT"; exit 1; }
git -C $DIR apply --check "$PWD/scripts/pool/chain97.patch" 2>/dev/null && git -C $DIR apply "$PWD/scripts/pool/chain97.patch"
[ -n "${RELAYER_ONLY:-}" ] || bash scripts/pool/verifiers.sh $DIR $COMMIT
cd $DIR
PNPM="npx --yes pnpm@10.27.0"
$PNPM install --frozen-lockfile --ignore-scripts $([ -n "${RELAYER_ONLY:-}" ] || echo --filter @privacy-pools-v2/contracts...) --filter @privacy-pools-v2/relayer...
for p in core-sdk evm-sdk stellar-sdk; do $PNPM --filter @privacy-pools-v2/$p build; done
$PNPM --filter @privacy-pools-v2/dust-rescue-prover --filter @privacy-pools-v2/relayer build
[ -n "${RELAYER_ONLY:-}" ] || (cd packages/contracts && forge build script/DeployE2ELocal.s.sol)
echo "Privacy Pools is ready."
