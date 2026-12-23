FROM oven/bun:1.2.21 AS bun
FROM node:26.12.0-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app

# Workspace manifests keep the shared lockfile valid. Only backend source is copied.
COPY package.json bun.lock ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/portal/package.json apps/portal/package.json
COPY apps/site/package.json apps/site/package.json
COPY packages/api/package.json packages/api/package.json
COPY packages/oxlint-plugin-flowfokus/package.json packages/oxlint-plugin-flowfokus/package.json
RUN bun install --frozen-lockfile
COPY apps/backend apps/backend
COPY packages/api packages/api
COPY packages/oxlint-plugin-flowfokus packages/oxlint-plugin-flowfokus
COPY oxlint.config.ts oxlint.config.ts
COPY scripts scripts
ENV CLOUDFLARE_SEND_METRICS=false WRANGLER_SEND_METRICS=false

# Cloudflare deploys the Worker bundle. This image is only for local work.
FROM base AS development
RUN chmod +x apps/backend/bin/docker-entrypoint
EXPOSE 4000
ENTRYPOINT ["/app/apps/backend/bin/docker-entrypoint"]
CMD ["bun", "run", "--cwd", "apps/backend", "dev"]
