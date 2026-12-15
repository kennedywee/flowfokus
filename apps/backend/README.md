# Flowfokus backend

The Cloudflare Workers API that will replace `apps/server`. It uses Hono, Effect, Drizzle and D1. #158 tracks the move. Until the cutover, `apps/server` still serves the API and owns `openapi.yaml`.

It now serves the health checks, `GET /up` and `GET /ready`.

## Run it

```sh
bun run --cwd apps/backend dev
```

Wrangler serves the Worker on port 4010 with a local D1 database.

## Check it

```sh
bun run --cwd apps/backend typecheck
bun run --cwd apps/backend test
bun run --cwd apps/backend build
```

`build` bundles the Worker with `wrangler deploy --dry-run`. It does not deploy.
