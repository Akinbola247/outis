#!/bin/bash
# Builds the Zcash command line wallet the gateway uses, and the Nym proxy it sends its network traffic through.
# Pinned version. Needs Rust; takes 20 to 60 minutes the first time. JOBS=8 is faster and hotter.
# Zcash upgrades its network now and then, and an older wallet then cannot read the chain. When that happens the gateway
# pauses ZEC and logs "could not read the chain": raise TAG to the newest zingolib release and run this again.
set -euo pipefail
cd "$(dirname "$0")/../.."
TAG=zingolib_v9.0.0-rc.0 # the first version that knows NU8, live on testnet and mainnet
for crate in "zingolib-cli" "zl-netutils --features nym --bin nym-proxy"; do
  name="${crate##* }"
  [ -x "vendor/zcash/bin/$name" ] && grep -qF "\"${crate%% *} " vendor/zcash/.crates.toml && grep -F "\"${crate%% *} " vendor/zcash/.crates.toml | grep -qF "tag=$TAG" && { echo "$name is already built."; continue; }
  # shellcheck disable=SC2086
  CARGO_TARGET_DIR="${ZEC_BUILD_DIR:-$PWD/vendor/zcash/build}" nice cargo install --git https://github.com/zingolabs/zingolib --tag "$TAG" $crate --root vendor/zcash --locked --force --jobs "${JOBS:-4}" "$@"
done
rm -rf vendor/zcash/build
