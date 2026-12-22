# Flowfokus

Flowfokus is a membership platform for service businesses, starting with gyms. It sells memberships, passes, and tickets, delivers what was bought, and records how members use it.

**Principle:** one identity, many organizations, and separate staff and customer relationships.

## Documents

| Document | Covers |
| --- | --- |
| [Domain](domain.md) | The Benefit Delivery Cycle and its business rules |
| [Architecture](architecture.md) | Stack, layout, API contract, Rails code, testing |
| [Identity and access](access.md) | Identity, sign-in, API areas, permissions, feature flags, WorkOS sync |
| [Development](development.md) | Local setup, fake users, commands, checks, lint |
| [Release](release.md) | Tags, workflows, previews, hosting, deploy steps |
| [Backend](../apps/backend/README.md) | The Cloudflare backend: storage per gym, migrations, scheduled jobs |
| [Design system](design-system.md) | Tokens, components, the gallery, screen rules |

## Scope

Built: organizations and locations, staff access with WorkOS roles, members with optional gym site sign-in, products with variants and prices, sales and payments, fulfillment, renewal, refunds, voids, revocation, programs, bookings, passes, tickets, online checkout with a test provider, and feature flags. Gym-defined forms run on `apps/backend` only.

The staff portal has five pages: Calendar, Members, Sales, Programs, and Products. Settings opens as a dialog.

Deferred: waitlists, courses, recurring billing, walk-in gym check-in, a real payment provider, custom gym domains, and the native mobile app. So are the Home, Inbox, Agents, Check-ins, and Reports pages. Do not build placeholders for them.

## How we keep these documents

- The documents describe the system as it is now. Keep each one short: `bun run docs:check` fails above 150 lines.
- Each topic has one home. Link to it instead of repeating it.
- Decisions and their reasons live in GitHub issues with the [`decision` label](https://github.com/kennedywee/flowfokus/issues?q=label%3Adecision). Open one with the Decision template. When it is decided, write the outcome in the issue and close it. Change a document only when a rule changes.
- Work to do lives in [issues](https://github.com/kennedywee/flowfokus/issues). Proof that a change works goes in its pull request.
- Exact fields, endpoints, and values live in the code: `db/schema.rb`, `openapi.yaml`, and the token files.
