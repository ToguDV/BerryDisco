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
COPY packages/design-tokens/package.json packages/design-tokens/
COPY packages/fs/package.json packages/fs/
COPY packages/test-utils/package.json packages/test-utils/
RUN pnpm install --prod --frozen-lockfile \
  && pnpm store prune \
  && rm -rf /root/.cache /root/.local/share/pnpm/store

COPY --from=build /app/dist ./dist
COPY --from=build /app/packages/db/migrations ./migrations

RUN mkdir -p /data/library /data/derived /data/inbox \
  && chown -R 1000:1000 /app /data
USER 1000:1000

ENV DATA_DIR=/data
ENV MIGRATIONS_DIR=/app/migrations
EXPOSE 8080

CMD ["node", "dist/server.js"]
