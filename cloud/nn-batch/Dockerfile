# Minimal multi-arch (linux/arm64 Axion c4a-highcpu & linux/amd64 c4-highcpu) shard generator
FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates zstd \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Headless physics, rules, match, and CPU/NN generator use ONLY Node built-ins (zero npm install needed!)
COPY package.json ./package.json
COPY shared ./shared
COPY scripts ./scripts
COPY cloud/nn-batch/entrypoint.sh /usr/local/bin/ububall-batch-entrypoint.sh

RUN chmod +x /usr/local/bin/ububall-batch-entrypoint.sh

ENV NODE_ENV=production
ENTRYPOINT ["/usr/local/bin/ububall-batch-entrypoint.sh"]
