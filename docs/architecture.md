# Architecture

## Technology

| Concern | Choice |
| --- | --- |
| API | Ruby on Rails 8 (`apps/server`), RSpec |
| Database | PostgreSQL |
| Web apps | TanStack Start (React) on Cloudflare Workers. Each app is the BFF for its browser session. |
| Staff portal UI | ui-sdk, pinned to an exact beta version, with Tailwind CSS v4 |
| Identity and roles | WorkOS AuthKit and WorkOS RBAC. See [Identity and access](access.md). |
| API contract | OpenAPI, with generated TypeScript types |
| Mobile | Expo. Deferred. |
| Tooling | Bun workspaces, mise |

WorkOS owns identity and staff access. Rails owns business data and rules.

## Layout

```text
apps/
  server/   Rails API. Owns openapi.yaml.
  backend/  Cloudflare Workers API that will replace server
  portal/   Staff portal
  site/     Gym site: public pages, shop, member area
packages/
  api/                       Generated API types and typed client
  oxlint-plugin-flowfokus/   Custom lint rules
docs/       These documents
```

```mermaid
flowchart LR
  contract["openapi.yaml"] -- "checked by specs" --> server["apps/server<br/>Rails API"]
  contract -- "generates" --> types["packages/api"]
  types --> portal["apps/portal"] & site["apps/site"]
  portal & site -- "HTTPS, from server code" --> server
```

- One build of the gym site serves every gym. The host decides which one.
- Clients hold no business rules. Client validation only helps people fill forms. Rails validates every write.
- Add a shared package only when two apps need the same code. Add an app only when there is a need.
- Each app owns its Dockerfiles and image.

## Backend on Cloudflare

`apps/backend` serves the same contract from Cloudflare Workers. Rails stays the default until the cutover ([#166](https://github.com/kennedywee/flowfokus/issues/166)).

- One D1 database, the directory, holds what gyms share: organizations, users, staff memberships, features, and WorkOS events.
- Each organization has one Durable Object with its own SQLite database. It holds the gym's records and runs its business rules.
- A schema change reaches a gym when its object next wakes. One failed gym does not stop the others.
- Money and capacity stay in the core tables. [Forms](domain.md#forms) can only add facts to them.

[apps/backend/README.md](../apps/backend/README.md) covers its code, migrations, and scheduled jobs.

## API contract

`apps/server/openapi.yaml` is the only source of API types. Never write API types by hand.

1. Change `openapi.yaml` and the Rails code in one pull request. Mark an operation that only `apps/backend` serves with `x-served-by: apps/backend`; the Rails specs skip it.
2. Run `bundle exec rspec`. Request specs check real responses against the contract.
3. Run `bun run contract:types` and commit the generated `packages/api`.
4. Run `bun run typecheck`.

CI compares the contract with the last stable tag, or with the base commit when no tag exists. A breaking change fails CI. A planned break goes in `apps/server/openapi-allowed-breaks.txt`, with the issue that explains it. Remove the line after the change ships.

A new response `enum` value is a break, because an old client may not handle it. A list that is meant to grow uses `x-extensible-enum`. `ErrorCode` is one: clients must handle a code they do not know.

The checks do not catch behavior changes with the same JSON shape, or old mobile versions still in use.

## Rails code

| Location | Contents |
| --- | --- |
| `app/models/` | Domain models and business rules |
| `app/models/concerns/` | Shared model behavior |
| `app/controllers/` | HTTP handling. Authentication and authorization concerns. |
| `app/jobs/` | Background work, including WorkOS sync |
| `lib/` | External integrations and infrastructure |

- There is no `app/services/` layer. Business rules belong in models and other Rails primitives.
- Use `db/schema.rb`, not `structure.sql`. A fresh schema load must restore every constraint.
- Tables use UUID primary keys and timestamps.
- Every tenant-owned record belongs to one organization.
- Enforce the rules of sensitive writes inside a database transaction.
- Sales, payments, and program writes take an `Idempotency-Key`, so a retry never makes a duplicate.

## Configuration

- Portal and site read the Rails URL and WorkOS settings from Worker variables and secrets. The same build works in every environment.
- Never put a secret in a Vite build variable. Never deploy `.dev.vars`.
- Rails reads its settings from environment variables.
- Production refuses demo access and test payments. Staff access stays off until `WORKOS_VERIFIED=true` is set after the live WorkOS checks pass.

## Testing

- Most tests use WorkOS test doubles. Local sign-in uses WorkOS Emulate.
- Every documented success response is checked against `openapi.yaml`.
- Cover authentication, permissions, member ownership, cross-organization isolation, staff and member isolation, organization switching, revoked access, and WorkOS sync.
- See [Development](development.md#checks) for the commands.
