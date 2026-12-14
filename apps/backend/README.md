# Flowfokus Backend (Cloudflare Workers + Hono + Effect + D1)

Cloudflare-native backend built with Hono, Effect TS, Drizzle ORM, and D1 SQLite.

## Scope

- Health probes: `GET /up`, `GET /ready`
- Public gym site API: `GET /public/organization`, `GET /public/products`, `GET /public/schedule`
- Staff API: `/staff/memberships`, `/staff/organization`, `/staff/locations`, `/staff/features`, `/staff/labs`, `/staff/team/*`, `/staff/overview`, `/staff/hosts`, `/staff/members/*`, `/staff/products/*`, `/staff/prices/*`, `/staff/variants/*`, `/staff/programs/*`, `/staff/occurrences/*`, `/staff/bookings/*`, `/staff/sales/*`
- Member area API: `/member/profile`, `/member/account`, `/member/link`, `/member/occurrences/:id`, `/member/bookings/*`, `/member/checkouts/*`
- WorkOS webhooks: `POST /webhooks/workos`
- OpenAPI contract in `openapi.yaml`, Drizzle schema in `src/db/schema/` generating SQLite/D1 migrations in `migrations/` via `drizzle-kit generate`.

## Schema changes

Edit `src/db/schema/*.ts`, then generate the next SQL migration:

```sh
bun run --cwd apps/backend db:generate
```

## Local development

Local dev uses minimal Docker: only WorkOS Emulate runs in `compose.yaml`. Run from the repo root:

```sh
bun run setup
bun run dev
```

Or run `apps/backend` on its own:

```sh
bun run --cwd apps/backend db:migrate:local
bun run --cwd apps/backend db:seed:local
bun run --cwd apps/backend dev
```

## Deploy to Cloudflare

1. Run `bunx wrangler d1 create flowfokus` and put the returned `database_id` in `apps/backend/wrangler.jsonc`.
2. Apply migrations remotely: `bunx wrangler d1 migrations apply flowfokus --remote` (from `apps/backend`).
3. Set secrets (`WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_WEBHOOK_SECRET`, `WORKER_SECRET`, `WORKOS_VERIFIED`).
4. Deploy: `bun run --cwd apps/backend deploy`.
