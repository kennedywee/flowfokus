# Development

Everything runs locally with no external account. Sign-in uses WorkOS Emulate in Docker with fake users.

## Run with Docker

```sh
docker compose build
docker compose run --rm server bin/rails db:prepare   # first run and after new migrations
docker compose up -d
```

| App | URL |
| --- | --- |
| Staff portal | `http://localhost:4001` |
| Gym site | `http://chainsaw.localhost:4002` |
| Rails API | `http://127.0.0.1:4000` |
| WorkOS Emulate | `http://localhost:4100` |

- Compose mounts the source, so Rails and Vite reload on edits. Rebuild with `docker compose up -d --build` after changing dependencies, Dockerfiles, or web configuration outside `src`.
- `db:prepare` loads demo data into a new database. Reload it with `docker compose run --rm server bin/rails db:seed`. Seeds never delete records; to start clean, run `bin/rails db:reset` with the server and jobs stopped.
- The `flowfokus-jobs` container retries WorkOS events and reconciles gyms.
- `*.localhost` names reach your machine without `/etc/hosts` entries.

## Run on the new backend

The portal and gym site can use [`apps/backend`](../apps/backend/README.md) instead of Rails. It keeps its own small set of demo data.

```sh
alias dcb='docker compose -f compose.yaml -f compose.backend.yaml'
dcb build backend portal site
dcb run --rm backend bun run --cwd apps/backend db:prepare:local   # first run and after new directory migrations
dcb up -d backend portal site
bun run workos:webhook http://backend:4010/webhooks/workos
```

The backend is at `http://127.0.0.1:4010`. To go back to Rails, run `docker compose up -d --remove-orphans` and `bun run workos:webhook`.

## Run apps on the host

```sh
mise install
bun run setup
bun run dev
```

PostgreSQL and WorkOS Emulate still run in Docker. Stop the Docker app containers first, because both modes use ports 4000–4002. After changing a version in `mise.toml`, run `mise lock` and commit both files.

## Fake users

Every fake user has the password `123123qwe`.

| Email | Gym and role |
| --- | --- |
| `kennedy@flowfokus.com` | Chainsaw Owner |
| `rachel@flowfokus.com` | Irongate Owner, Chainsaw Manager. Use her to test switching. |
| `aiman@flowfokus.com` | Chainsaw Receptionist |
| `dana@flowfokus.com` | Chainsaw Developer. Use her to set feature flags. |
| `aina@`, `farid@`, `ravi@`, `sharmila@flowfokus.com` | Chainsaw Receptionists. Hosts of the demo programs. |
| `patrick@example.com` | No staff access. Use him for member sign-in. |

Change users and roles in `workos-emulate.config.yaml`, then run `docker compose restart workos server` and reconcile (below). A restart clears the emulator's sessions, so sign in again.

## Member sign-in

1. In the portal, open the member Patrick Ng and choose **Create link code**.
2. Open `http://chainsaw.localhost:4002/sign-in` and sign in as `patrick@example.com`.
3. Enter the code. The account page shows what the desk recorded.

## Optional settings

| Setting | Effect |
| --- | --- |
| `FLOWFOKUS_TEST_PAYMENTS=true docker compose up -d server jobs` (or `dcb up -d backend`) | The gym site sells online through a test provider. No money moves. |
| `FLOWFOKUS_DEMO_MODE=true docker compose up -d server portal` | Skips sign-in with a fixed demo actor. |
| `FLOWFOKUS_DEV_AUTH_HOSTS` and `FLOWFOKUS_WORKOS_BIND_IP=0.0.0.0` in `.env` | Sign in from another device, for example over Tailscale. Keep `localhost` in the host list. Recreate `workos server portal` after a change. |
| `scripts/links` | On a Boat machine, prints HTTPS links for the portal and the emulator. The portal link holds an access token: treat it like a password. |

Production refuses test payments, demo mode, and emulator settings.

## WorkOS sync commands

New emulator users sync through signed webhooks. The emulator does not send events for its seed file, so reconcile after changing the seed or restarting it:

```sh
docker compose exec -T server bin/rails workos:reconcile               # all linked gyms
docker compose exec -T -e ORGANIZATION=chainsaw server bin/rails workos:reconcile
docker compose exec -T server bin/rails workos:events:status           # what needs attention
docker compose exec -T server bin/rails workos:events:retry            # failed and stale events
docker compose exec -T -e EVENT=<id> server bin/rails workos:events:retry
bun run workos:webhook   # point the emulator back at Docker Rails after host runs
```

## Checks

```sh
bun run check              # with host runtimes
bash scripts/check-docker  # without host runtimes
```

`bun run check` runs RuboCop, Oxlint, Knip, the custom lint rule tests, `design:check`, the docs check, contract checks, RSpec, web tests, type checks, and builds. CI runs the same checks.

With the apps running, run the smoke checks that cover your change. They write records to the local database.

| Command | Covers |
| --- | --- |
| `bun run smoke:auth` | Signed tokens, organization isolation, permissions, refresh, revocation, the membership workflow |
| `bun run smoke:session` | The portal's session cookie, refresh fallback, and revocation |
| `bun run smoke:identity` | WorkOS webhooks, duplicates, bad signatures, removal |
| `bun run smoke:workflows` | Catalog, sales, payments, refunds, renewal, revocation, voids, team, member linking |

## Lint rules

Lint backs up the enforceable rules in `AGENTS.md`:

- **Rails:** `rubocop-rails-omakase` plus the cops in `apps/server/lib/rubocop/cop/flowfokus/`: `NoServiceObjects`, `NoStructureSql`, `NoComments`, and `TenantScope`. `TenantScope` refuses bare queries on tenant-owned models in staff and member controllers.
- **JS and TS:** `oxlint --deny-warnings` with type-aware rules and the custom rules in `packages/oxlint-plugin-flowfokus/`. They forbid comments, inline disables, `useEffect`, browser storage, other icon libraries, and hand-written API types.
- **CSS:** `design:check` rejects literal colors outside the palette files.
- **Docs:** `docs:check` fails when a file in `docs/` exceeds 150 lines or a Markdown link points to a missing file.
- **Unused code:** Knip.
- **Pre-commit:** `.githooks/pre-commit` runs `lint-staged`. Run `bun run prepare` once to turn it on.
