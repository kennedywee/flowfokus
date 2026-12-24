# Flowfokus

Flowfokus is a membership platform for businesses that work with bookings and members, such as gyms, studios, salons, and clinics. It sells memberships, passes, and tickets, delivers what was bought, and records how members use it.

**Principle:** one identity, many organizations, and separate staff and customer relationships.

## Documents

| Document | Covers |
| --- | --- |
| [Domain](domain.md) | The Benefit Delivery Cycle and its business rules |
| [Assistant](assistant.md) | The AI chat, on its own page and beside every other page: what it can read, prepare, and change, its budget, and its key |
| [Shape](shape.md) | How a business makes the portal its own: onboarding, Customize, live changes, undo |
| [Apps](apps.md) | Apps that a business builds: drafts, preview, apply, undo, and the tools for an agent |
| [Automations](automations.md) | Work that runs without a person: triggers, steps, the canvas, and runs |
| [Public pages](public-pages.md) | Pages of an app on the public site, and what members can do there |
| [Code in apps](app-code.md) | Code that decides an action: how it runs, its limits, and how to write it |
| [Views](views.md) | Interactive screens in React that the assistant writes: the kit, what they can change, and where they are on |
| [Architecture](architecture.md) | System diagram, stack, layout, API contract, testing |
| [Identity and access](access.md) | Identity, sign-in, API areas, permissions, WorkOS sync |
| [Development](development.md) | Local setup, fake users, commands, checks, lint |
| [Release](release.md) | Tags, workflows, previews, hosting, deploy steps |
| [Backend](../apps/backend/README.md) | The backend: storage per business, migrations, scheduled jobs |
| [Design system](design-system.md) | Tokens, components, the gallery, screen rules |

## Scope

Built: organizations and locations, staff access with WorkOS roles, members with optional public site sign-in, products with variants and prices, sales and payments, fulfillment, renewal, refunds, voids, revocation, programs, bookings, passes, tickets, and online checkout with a test provider. Businesses can also define their own forms and metaobjects, and build [apps](apps.md) from them. The [shape](shape.md) makes the portal the software of one business: its pages, names, fields, rules, and color.

The staff portal has nine pages: Calendar, Members, Sales, Programs, Products, Forms, Metaobjects, Apps, and Automations. The pages of a business's own apps follow them. The shape can replace this sidebar. A new business starts without one and chooses what it runs. People who manage settings also have the [Assistant](assistant.md) above them. Settings opens as a dialog.

Deferred: waitlists, courses, recurring billing, walk-in check-in, a real payment provider, custom domains, and the native mobile app. So are the Home, Inbox, Agents, Check-ins, and Reports pages. Do not build placeholders for them.

## How we keep these documents

- The documents describe the system as it is now. Keep each one short: `bun run docs:check` fails above 150 lines.
- Each topic has one home. Link to it instead of repeating it.
- Decisions and their reasons live in GitHub issues with the [`decision` label](https://github.com/kennedywee/flowfokus/issues?q=label%3Adecision). Open one with the Decision template. When it is decided, write the outcome in the issue and close it. Change a document only when a rule changes.
- Work to do lives in [issues](https://github.com/kennedywee/flowfokus/issues). Proof that a change works goes in its pull request.
- Exact fields, endpoints, and values live in the code: the Drizzle schemas, `openapi.yaml`, and the token files.
