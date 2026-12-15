# Flowfokus backend

The Cloudflare Workers API that will replace `apps/server`. It uses Hono, Effect, Drizzle and D1. #158 tracks the move. Until the cutover, `apps/server` still serves the API and owns `openapi.yaml`.

It now serves the health checks, `GET /up` and `GET /ready`.

## Run it

```sh
bun run --cwd apps/backend dev
```

Wrangler serves the Worker on port 4010 with a local D1 database.

## Database

The Drizzle schema is in `src/db/schema/`. Wrangler applies the SQL in `migrations/` in order.

The database enforces only primary keys, `NOT NULL`, unique indexes and plain foreign keys. The app validates values, states, and that linked records belong to the current organization. Do not add `CHECK` constraints or triggers.

```sh
bun run --cwd apps/backend db:migrate:local
bun run --cwd apps/backend db:seed:local
```

After you change the schema, run `db:generate` to write the next migration. Do not edit a migration that a remote database has applied. Add a new one instead.

Tests run every migration on an in-memory SQLite database (`src/test/d1.ts`).

## Check it

```sh
bun run --cwd apps/backend typecheck
bun run --cwd apps/backend test
bun run --cwd apps/backend build
```

`build` bundles the Worker with `wrangler deploy --dry-run`. It does not deploy.
