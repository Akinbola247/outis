# The Outis server: gateway, web app and, on testnet, our pool's services. Build the web app first with `pnpm launch`.
# Holds no secrets: keys arrive as environment variables, and state lives on the disk mounted at /app/data.

# The Zcash wallet and the Nym proxy it uses. Slow the first time, then cached.
FROM rust:1.99-bookworm AS zcash
RUN apt-get update && apt-get install -y --no-install-recommends protobuf-compiler libprotobuf-dev clang libclang-dev cmake && rm -rf /var/lib/apt/lists/*
WORKDIR /w
COPY scripts/zec/build.sh scripts/zec/build.sh
RUN mkdir -p vendor/zcash && JOBS="$(nproc)" scripts/zec/build.sh && strip vendor/zcash/bin/*

# 0xbow's relayer at our pinned commit. Only the testnet copy of the pool needs it.
FROM node:22-bookworm AS relayer
WORKDIR /w
COPY scripts/pool scripts/pool
RUN RELAYER_ONLY=1 bash scripts/pool/fetch.sh && rm -rf vendor/privacy-pools/.git vendor/privacy-pools/audits

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libssl3 && rm -rf /var/lib/apt/lists/* && npm install -g pnpm@12.4.1
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile
COPY --from=zcash /w/vendor/zcash/bin vendor/zcash/bin
COPY --from=relayer /w/vendor/privacy-pools vendor/privacy-pools
ENV NODE_ENV=production HOME=/home/node OUTIS_NETWORK=bsc-testnet
EXPOSE 8787
# The disk arrives owned by root; everything else runs as an ordinary user.
CMD ["sh", "-c", "mkdir -p data && chown -R node:node data && exec setpriv --reuid=node --regid=node --init-groups node --import tsx scripts/start.ts \"$OUTIS_NETWORK\""]
