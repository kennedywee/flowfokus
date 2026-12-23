# Flowfokus backend

The Flowfokus API, on Cloudflare Workers. It uses Hono, Effect, and Drizzle. It owns business rules, permissions, and business data, and serves [`packages/api/openapi.yaml`](../../packages/api/openapi.yaml).

## How it stores data

```mermaid
flowchart LR
  request["API request"] --> gateway["Gateway Worker<br/>token, slug, rate limit"]
  gateway --> directory[("Directory, D1<br/>businesses, users, staff, features")]
  gateway -- "caller and request" --> a["Durable Object<br/>Chainsaw + SQLite"]
  gateway -- "caller and message" --> chats["Assistant object<br/>Chainsaw + SQLite"]
  chats -- "app tools, as the caller" --> a
  gateway --> b["Durable Object<br/>Irongate + SQLite"]
```

- **Directory:** one D1 database for what every business shares: organizations, users, staff memberships, feature states, and WorkOS events.
- **Organization object:** one Durable Object per business, named by the organization's ID. Its SQLite database holds members, catalog, programs, sales, bookings, forms, and metaobjects.
- The gateway checks who is calling. The object runs the business rules. One business never opens another business's database.
- A write runs in one `transactionSync`, so checking a spot and taking it cannot be split by another request. Never `await` outside I/O inside a transaction.
- D1 and Durable Object SQLite refuse a query with more than 100 bound values. Join tables instead of passing a list of IDs. The test database has the same limit.

| Folder | Contents |
| --- | --- |
| `src/gateway/` | Authentication, rate limits, WorkOS webhooks and sync, staff, features |
| `src/directory/` | The D1 schema and queries |
| `src/assistant/` | A second Durable Object per business: its [assistant](../../docs/assistant.md) chats and budget |
| `src/organization/` | The Durable Object: schema, rules in `domain/`, routes, jobs |

## Scheduled work

Work that must happen later is a row in `scheduled_jobs`. One alarm per business wakes the object for the earliest row. A failed job is retried with a growing wait, and stops after eight attempts. One job releases an unpaid checkout hold after 30 minutes. The other runs the [date automations](../../docs/apps.md#automations) of an app object, each day and after a save.

A Cron Trigger runs `src/gateway/workos-sync/` every five minutes. It retries WorkOS events and syncs staff. See [WorkOS sync](../../docs/access.md#workos-sync).

## Run it

`docs/development.md` has the Docker setup with the portal and the public site. To run the backend alone on the host:

```sh
cp apps/backend/.dev.vars.example apps/backend/.dev.vars
bun run --cwd apps/backend db:prepare:local   # first run and after new directory migrations
bun run --cwd apps/backend dev                # http://localhost:4000
```

`dev` starts `src/dev.ts`, which also loads the demo records in `seeds/organizations/`. Production starts `src/index.ts`, which has no demo records.

## Change the schema

```sh
bun run --cwd apps/backend db:generate:directory      # after a change in src/directory/schema.ts
bun run --cwd apps/backend db:generate:organization   # after a change in src/organization/db/schema/
```

Commit the generated files. Never edit a migration that has shipped.

A business's database migrates when its object wakes on the new code, before it answers a request. Each migration runs in its own transaction. If one fails, that business stays on its last good schema and answers with errors until a fix ships. Other businesses are not affected. `docs/release.md` has the rollout steps.

**A migration must not rebuild a table by renaming a copy.** Drizzle generates "create new, copy, drop, rename" for changes SQLite cannot do in place. That pattern fails here, because foreign keys stay on. Rewrite the generated SQL in this order:

1. `CREATE TABLE old AS SELECT * FROM the_table`
2. `DROP TABLE the_table`
3. Create `the_table` with its final name, and its indexes.
4. Copy the rows back, then drop `old`.

The migrator defers foreign keys and checks them before it commits.

To give a table a new name, use only `ALTER TABLE old RENAME TO new`. SQLite then updates the foreign keys that point to it. Drizzle adds rebuilds after that line. Remove them, as in `0006_rename_apps.sql`.

## Check it

```sh
bun run --cwd apps/backend typecheck
bun run --cwd apps/backend test
bun run --cwd apps/backend build   # bundles with a dry run; deploys nothing
```

The tests give each business its own in-memory SQLite database. They do not run `workerd`, so check alarms and object calls with `dev`.
