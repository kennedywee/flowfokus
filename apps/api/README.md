# Flowfokus API (Cloudflare Workers + Hono + D1)

Cloudflare-native API spike using Hono, Drizzle ORM, and D1 SQLite alongside `apps/server`.

## Scope

- Health probes: `GET /up`, `GET /ready`
- Public gym site API: `GET /public/organization`, `GET /public/products`, `GET /public/schedule`
- Drizzle schema (`src/db/schema.ts`) generating SQLite/D1 migrations in `migrations/` via `drizzle-kit generate`.

## Schema changes

Edit `src/db/schema.ts`, then generate the next SQL migration:

```sh
bun run --cwd apps/api db:generate
```

## Local development

```sh
bun run --cwd apps/api db:migrate:local
bun run --cwd apps/api db:seed:local
bun run --cwd apps/api dev
```

Verify locally:

```sh
curl http://127.0.0.1:4000/up
curl http://127.0.0.1:4000/ready
curl -H 'Flowfokus-Organization: chainsaw' http://127.0.0.1:4000/public/organization
curl -H 'Flowfokus-Organization: chainsaw' http://127.0.0.1:4000/public/products
curl -H 'Flowfokus-Organization: chainsaw' http://127.0.0.1:4000/public/schedule
```

## Deploy to Cloudflare

1. Run `bunx wrangler d1 create flowfokus` and put the returned `database_id` in `apps/api/wrangler.jsonc`.
2. Apply migrations remotely: `bunx wrangler d1 migrations apply flowfokus --remote` (from `apps/api`).
3. Deploy: `bun run --cwd apps/api deploy`.
