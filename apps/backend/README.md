# Flowfokus backend

The Flowfokus API, on Cloudflare Workers. It uses Hono, Effect, and Drizzle. It owns business rules, permissions, and business data, and serves [`packages/api/openapi.yaml`](../../packages/api/openapi.yaml).

## How it stores data

```mermaid
flowchart LR
  request["API request"] --> gateway["Gateway Worker<br/>token, slug, rate limit"]
  gateway --> directory[("Directory, D1<br/>businesses, users, staff")]
  gateway -- "caller and request" --> a["Durable Object<br/>Chainsaw + SQLite"]
  gateway -- "caller and message" --> chats["Assistant object<br/>Chainsaw + SQLite"]
  chats -- "app tools, as the caller" --> a
  gateway --> b["Durable Object<br/>Irongate + SQLite"]
```

- **Directory:** one D1 database for what every business shares: organizations, users, staff memberships, and WorkOS events.
- **Organization object:** one Durable Object per business, named by the organization's ID. Its SQLite database holds members, catalog, programs, sales, bookings, forms, and metaobjects.
- The gateway checks who is calling. The object runs the business rules. One business never opens another business's database.
- A write runs in one `transactionSync`, so checking a spot and taking it cannot be split by another request. Never `await` outside I/O inside a transaction.
- D1 and Durable Object SQLite refuse a query with more than 100 bound values. Join tables instead of passing a list of IDs. The test database has the same limit.

| Folder | Contents |
| --- | --- |
| `src/gateway/` | Authentication, rate limits, WorkOS webhooks and sync, staff |
| `src/directory/` | The D1 schema and queries |
| `src/assistant/` | A second Durable Object per business: its [assistant](../../docs/assistant.md) chats and budget |
| `src/organization/` | The Durable Object: schema, rules in `domain/`, routes, jobs |

## Events

An event says what happened, such as `sale.paid` or `entry.created`. It is a row in `events`, saved in the transaction of the record that it is about. When that save fails, no event stays.

- The code that saves a record also records its event, with `recordEvents` in `src/organization/domain/events/`. `reportEvent` also starts the [automations](../../docs/apps.md#automations) of a booking or a paid sale.
- One save can record several events. They share a `group_id`, which is the ID of the outermost transaction.
- `EVENT_TYPES` lists the types, and `EventPayloads` holds the facts of each one. Add payload fields, but do not rename or remove them.
- A payload has IDs, amounts, and times. It has no names, emails, reasons, or entry values.
- Only the cleanup job deletes events, after 90 days. Nothing changes one.

[#236](https://github.com/kennedywee/flowfokus/issues/236) has the design and the reasons.

## Scheduled work

Work that must happen later is a row in `scheduled_jobs`. One alarm per business wakes the object for the earliest row. A failed job is retried with a growing wait, and stops after eight attempts. The jobs are:

- `release_checkout_hold` releases an unpaid checkout hold after 30 minutes.
- `start_automation` finds the members who are due for a daily [automation of the business](../../docs/automations.md), and `advance_automation_run` takes one run through its next steps.
- `run_automations` runs the [date automations](../../docs/apps.md#automations) of an app object, each day and after a save.
- `delete_old_events` deletes [events](#events) older than 90 days. It waits until a business has one.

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
