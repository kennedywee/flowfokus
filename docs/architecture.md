# Architecture

## Technology

| Concern | Selection |
| --- | --- |
| Repository | Monorepo with a shared API contract. See [Monorepo](monorepo.md). |
| API | Cloudflare Workers with Hono, Effect TS, and Drizzle ORM (`apps/backend`) |
| Web clients | TanStack Start (React) on Cloudflare Workers (`apps/portal`, `apps/site`). Each app is the BFF for its browser session. |
| Mobile client | Expo. Deferred. |
| API contract | OpenAPI (`apps/backend/openapi.yaml`), with generated TypeScript types |
| Database | Cloudflare D1 (SQLite), managed with Drizzle schema and migrations |
| Hosting | Cloudflare Workers for backend, staff portal, and gym sites. See [Release](release.md#hosting). |
| Identity | WorkOS AuthKit. Web apps use `@workos/authkit-tanstack-react-start`. See [Authentication](authentication.md). |
| Roles and permissions | WorkOS RBAC, enforced in the backend. |
| Tests | Bun test (in-memory SQLite D1 harness), contract checks, TypeScript type checks, Oxlint |
| Tooling | Bun workspaces, mise |

## Responsibilities

WorkOS decides **who a user is and which staff permissions they hold**. The backend decides **which records they can access and whether an operation is valid**.

| WorkOS | Backend (`apps/backend`) |
| --- | --- |
| Identity, sign-in methods (OAuth, passwords, passkeys, MFA), and sessions | Local references to users and organizations |
| Organizations | Members, locations, and all business data |
| Staff memberships and invitations | Domain rules |
| Roles, permissions, and custom roles | Permission enforcement and tenant isolation |
| SSO and Directory Sync, when required | Webhook processing and audit records |

The backend stores no passwords. See [Identity](identity.md) and [Authorization](authorization.md).

## Backend code layout

Inside `apps/backend/src`:

| Location | Contents |
| --- | --- |
| `db/` | Drizzle schema modules (`db/schema/`), D1 client (`Database` service with `query` and atomic `batch`) |
| `domain/` | Operation-focused domain folders (`bookings/`, `catalog/`, `checkouts/`, `member-links/`, `sales/`, `serializers/`, `team/`) and shared `queries.ts` |
| `routes/` | Hono HTTP route handlers split by area (`health`, `public/`, `staff-*`, `member/`, `webhooks/`) |
| `http/` | Effect request runtime, auth middleware, error formatting, idempotency, time helpers |
| `integrations/` | External integrations (WorkOS JWT/JWKS, webhooks, Management API) |

Every non-test `.ts` file in `apps/backend/src/` stays under 300 non-blank lines (enforced by Oxlint).

## Data conventions

- `apps/backend/src/db/schema/` is the schema source of truth. Generate D1 migrations with `bun run --cwd apps/backend db:generate`.
- Tables use UUID primary keys, composite tenant foreign keys, check constraints, and `created_at` / `updated_at`.
- Money uses integer minor units with a currency. No floating-point money.
- Every tenant-owned record belongs to one organization. See [Authorization](authorization.md#tenant-isolation).
- Multi-step writes use `Database.batch` so statements execute atomically in one D1 transaction and stay under per-request query caps.

## Development and testing

- Local staff development uses WorkOS Emulate in Docker. See [Local staff authentication](local-auth.md). Live integration checks use the [staging environment](deployment.md#environments) and WorkOS Staging.
- Most tests must not call live WorkOS APIs. Use test doubles and the in-memory SQLite D1 harness (`apps/backend/src/test/d1.ts`).
- Every API response is typed against `openapi.yaml` via `@flowfokus/api`. See [Monorepo](monorepo.md#api-contract).
- Test coverage must include: authentication, permission enforcement, member ownership, cross-organization isolation, staff and member isolation, organization switching, role changes and revoked access, idempotency, D1 batching, and WorkOS sync.

## Extension rule

New product types must reuse the same sale, payment, and fulfillment flow. Do not build a general rules engine. Add behavior when a supported workflow needs it.
