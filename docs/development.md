# Development

Everything runs locally with no external account. Sign-in uses WorkOS Emulate in Docker with fake users.

## Run with Docker

```sh
docker compose build
docker compose run --rm backend bun run --cwd apps/backend db:prepare:local   # first run and after new directory migrations
docker compose up -d
```

| App | URL |
| --- | --- |
| Staff portal | `http://localhost:4001` |
| Public site | `http://chainsaw.localhost:4002` |
| API | `http://127.0.0.1:4000` |
| WorkOS Emulate | `http://localhost:4100` |

- Compose mounts the source, so Wrangler and Vite reload on edits. Rebuild with `docker compose up -d --build` after changing dependencies, Dockerfiles, or web configuration outside `src`.
- `db:prepare:local` loads a small set of demo businesses and staff. Each demo business loads its own records when it first wakes. Seeds never delete records. To start clean, run `docker compose down`, then `docker volume rm flowfokus_backend_data`, then prepare again.
- Read stored rows with `docker compose exec backend node apps/backend/scripts/query.mjs chainsaw "select name from members"`. Use `directory` instead of a slug for businesses and staff.
- `*.localhost` names reach your machine without `/etc/hosts` entries.

## Run apps on the host

```sh
mise install
bun run setup
bun run dev
```

WorkOS Emulate still runs in Docker. Stop the Docker app containers first, because both modes use ports 4000–4002. After changing a version in `mise.toml`, run `mise lock` and commit both files.

## Fake users

Every fake user has the password `123123qwe`.

| Email | Business and role |
| --- | --- |
| `kennedy@flowfokus.com` | Chainsaw Owner |
| `rachel@flowfokus.com` | Irongate Owner, Chainsaw Manager. Use her to test switching. |
| `nora@flowfokus.com` | Sunrise Owner. The business is new and empty, so it opens onboarding. |
| `aiman@flowfokus.com` | Chainsaw Receptionist |
| `aina@`, `farid@`, `ravi@`, `sharmila@flowfokus.com` | Chainsaw Receptionists. Hosts of the demo programs. |
| `patrick@example.com` | No staff access. Use him for member sign-in. |

Change users and roles in `workos-emulate.config.yaml`, then run `docker compose restart workos` and sync (below). A restart clears the emulator's sessions, so sign in again.

## Member sign-in

1. Open `http://chainsaw.localhost:4002/sign-in` and sign in as `patrick@example.com`. The business knows this email, so the account page opens.
2. Sign in with an email the business does not know, such as `ravi@flowfokus.com`, to see **Join Chainsaw**.

## Optional settings

| Setting | Effect |
| --- | --- |
| `FLOWFOKUS_TEST_PAYMENTS=true docker compose up -d backend` | The public site sells online through a test provider. No money moves. |
| `FLOWFOKUS_TEST_ASSISTANT=true docker compose up -d backend` | The [assistant](assistant.md) gives scripted practice answers. It calls no AI model. |
| `FLOWFOKUS_DEMO_MODE=true docker compose up -d backend portal` | Skips sign-in with a fixed demo actor. |
| `FLOWFOKUS_DEV_AUTH_HOSTS` and `FLOWFOKUS_WORKOS_BIND_IP=0.0.0.0` in `.env` | Sign in from another device, for example over Tailscale. Keep `localhost` in the host list. Recreate `workos portal` after a change. |
| `scripts/links` | On a Boat machine, prints HTTPS links for the portal and the emulator. The portal link holds an access token: treat it like a password. |

Production refuses test payments, the practice assistant, demo mode, and emulator settings.

## WorkOS sync commands

New emulator users sync through signed webhooks. The emulator does not send events for its seed file, so sync after changing the seed or restarting it. Local runs have no schedule, so these commands are the only sync besides webhooks:

```sh
bun run workos:sync chainsaw   # one business now
bun run workos:sync            # retry due events, and sync businesses whose last sync is old
bun run workos:webhook         # point the emulator back at Docker after host runs
```

Set `BACKEND_URL` and `OPERATIONS_SECRET` to run them against another environment.

## Checks

```sh
bun run check              # with host runtimes
bash scripts/check-docker  # without host runtimes
```

`bun run check` runs Oxlint, Knip, the custom lint rule tests, `design:check`, the docs check, contract checks, web and backend tests, type checks, and builds. They run at the same time, and only a failed check prints its log. `bun run check code` and `bun run check tests` run one part. CI runs the same checks.

With the apps running, run the smoke checks that cover your change. They write records to the local database.

| Command | Covers |
| --- | --- |
| `bun run smoke:auth` | Signed tokens, organization isolation, permissions, refresh, revocation, the membership workflow |
| `bun run smoke:session` | The portal's session cookie, refresh fallback, and revocation |
| `bun run smoke:identity` | WorkOS webhooks, duplicates, bad signatures, removal |
| `bun run smoke:workflows` | Catalog, sales, payments, refunds, renewal, revocation, voids, team, member linking |

## Lint rules

Lint backs up the enforceable rules in `AGENTS.md`:

- **JS and TS:** `oxlint --deny-warnings` with type-aware rules and the custom rules in `packages/oxlint-plugin-flowfokus/`. They forbid comments, inline disables, `useEffect`, browser storage, other icon libraries, and hand-written API types.
- **CSS:** `design:check` rejects literal colors outside the palette files.
- **Docs:** `docs:check` fails when a file in `docs/` exceeds 150 lines or a Markdown link points to a missing file.
- **Unused code:** Knip.
- **Pre-commit:** `.githooks/pre-commit` runs `lint-staged`. Run `bun run prepare` once to turn it on.
