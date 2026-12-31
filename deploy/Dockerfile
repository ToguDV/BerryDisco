# syntax=docker/dockerfile:1.7
#
# One image, three entrypoints: dist/server.js, dist/worker.js and dist/cli.js.
# The build bundles the workspace TypeScript into plain ESM; only the native
# modules (sharp, @node-rs/argon2) and essentia.js (its WASM is located next to
# its own file) remain in node_modules.

FROM node:22-bookworm-slim AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
RUN corepack enable && corepack prepare pnpm@11.15.1 --activate

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/desktop/package.json apps/desktop/
COPY packages/auth/package.json packages/auth/
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/enrichment/package.json packages/enrichment/
COPY packages/soulseek/package.json packages/soulseek/
COPY packages/design-tokens/package.json packages/design-tokens/
COPY packages/fs/package.json packages/fs/
COPY packages/test-utils/package.json packages/test-utils/
RUN pnpm install --frozen-lockfile

COPY . .
RUN node scripts/build.mjs

FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@11.15.1 --activate \
  && apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates ffmpeg \
  && apt-get upgrade -y \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/desktop/package.json apps/desktop/
COPY packages/auth/package.json packages/auth/
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/enrichment/package.json packages/enrichment/
COPY packages/soulseek/package.json packages/soulseek/
COPY packages/design-tokens/package.json packages/design-tokens/
COPY packages/fs/package.json packages/fs/
COPY packages/test-utils/package.json packages/test-utils/
# The runtime image ships no package manager. Nothing at runtime spawns npm, npx or pnpm
# (entrypoints are `node dist/*.js`, the healthcheck is `node -e`; the build stage keeps the
# toolchain), and Node's bundled npm carried its own HIGH/CRITICAL advisories (tar, pacote,
# sigstore, cross-spawn, …) into every Trivy scan of the shipped image (A24). The pnpm store
# is hard-linked into node_modules, so removing /pnpm after install removes no library bytes.
RUN pnpm install --prod --frozen-lockfile \
  && pnpm store prune \
  && rm -rf /root/.cache /root/.local/share/pnpm/store /pnpm \
    /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v1.22.22 \
  && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/pnpm /usr/local/bin/pnpx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

COPY --from=build /app/dist ./dist
COPY --from=build /app/packages/db/migrations ./migrations

RUN mkdir -p /data/library /data/derived /data/inbox /data/soulseek \
  && chown -R 1000:1000 /app /data
USER 1000:1000

ENV DATA_DIR=/data
ENV MIGRATIONS_DIR=/app/migrations
EXPOSE 8080

CMD ["node", "dist/server.js"]
