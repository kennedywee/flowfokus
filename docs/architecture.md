# Architecture

![Browsers call the portal or the public site. Both call the gateway Worker, which checks the caller and forwards to the Durable Object of one business. That object holds the core records and the business's own apps. A second object runs the assistant with Claude. App code runs in a sandbox. WorkOS handles sign-in and staff roles. A shared D1 directory holds businesses, users, and staff memberships.](images/architecture.svg)

Each business has its own backend and database. Flowfokus owns the core. A business shapes the layer on top of it with [apps](apps.md#from-draft-to-live).

## Technology

| Concern | Choice |
| --- | --- |
| API | Cloudflare Workers (`apps/backend`) with Hono, Effect, and Drizzle |
| Database | One Durable Object with SQLite per business, and a shared D1 directory |
| Web apps | TanStack Start (React) on Cloudflare Workers. Each app is the BFF for its browser session. |
| Staff portal UI | ui-sdk, pinned to an exact beta version, with Tailwind CSS v4 |
| Identity and roles | WorkOS AuthKit and WorkOS RBAC. See [Identity and access](access.md). |
| API contract | OpenAPI, with generated TypeScript types |
| Mobile | Expo. Deferred. |
| Tooling | Bun workspaces, mise |

WorkOS owns identity and staff access. The backend owns business data and rules.

## Layout

```text
apps/
  backend/  API, business rules, and business data
  portal/   Staff portal
  site/     Public site: public pages, shop, member area
packages/
  api/                       openapi.yaml, generated types, and typed client
  oxlint-plugin-flowfokus/   Custom lint rules
docs/       These documents
```

```mermaid
flowchart LR
  contract["packages/api<br/>openapi.yaml"]
  contract -- "generates" --> types["packages/api<br/>types and client"]
  types --> portal["apps/portal"] & site["apps/site"] & backend["apps/backend"]
  portal & site -- "HTTPS, from server code" --> backend
```

- One build of the public site serves every business. The host decides which one.
- Clients hold no business rules. Client validation only helps people fill forms. The backend validates every write.
- Add a shared package only when two apps need the same code. Add an app only when there is a need.
- Each app owns its Dockerfiles and image.

## Backend

- One D1 database, the directory, holds what businesses share: organizations, users, staff memberships, and WorkOS events.
- Each organization has one Durable Object with its own SQLite database. It holds the business's records and runs its business rules.
- A business that uses the [assistant](assistant.md) has a second Durable Object for its chats and budget. It reaches the business's records through the app tools and the staff API, as the person who asked.
- A schema change reaches a business when its object next wakes. One failed business does not stop the others.
- Enforce the rules of sensitive writes inside one database transaction.
- Every query on business records names the current organization, although each business has its own database.
- Sales, payments, and program writes take an `Idempotency-Key`, so a retry never makes a duplicate.
- Money and capacity stay in the core tables. [Forms](domain.md#forms), [metaobjects](domain.md#metaobjects), and [apps](apps.md) can add facts to them. An app can also [refuse a booking or a sale](app-code.md#decisions).

[apps/backend/README.md](../apps/backend/README.md) covers its code, migrations, and scheduled jobs.

## API contract

`packages/api/openapi.yaml` is the only source of API types. Never write API types by hand.

1. Change `openapi.yaml` and the backend in one pull request.
2. Run `bun run contract:types` and commit the generated `packages/api/src/schema.d.ts`. The backend, the portal, and the public site all use these types.
3. Run `bun run typecheck` and `bun run test:backend`.

CI compares the contract with the last stable tag, or with the base commit when no tag exists. A breaking change fails CI. A planned break goes in `packages/api/openapi-allowed-breaks.txt`, with the issue that explains it. Remove the line after the change ships.

A new response `enum` value is a break, because an old client may not handle it. A list that is meant to grow uses `x-extensible-enum`. `ErrorCode` is one: clients must handle a code they do not know.

The checks do not catch behavior changes with the same JSON shape, or old mobile versions still in use.

## Configuration

- Portal and site read the API URL and WorkOS settings from Worker variables and secrets. The same build works in every environment.
- Never put a secret in a Vite build variable. Never deploy `.dev.vars`.
- The backend reads its settings from Worker variables and secrets.
- Production refuses demo access and test payments. Staff access stays off until `WORKOS_VERIFIED=true` is set after the live WorkOS checks pass.

## Testing

- Most tests use WorkOS test doubles. Local sign-in uses WorkOS Emulate.
- The backend tests run every route against in-memory databases with the real migrations.
- Cover authentication, permissions, member ownership, cross-organization isolation, staff and member isolation, organization switching, revoked access, and WorkOS sync.
- See [Development](development.md#checks) for the commands.
