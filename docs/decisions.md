# Decisions

The accepted design decisions. The rules themselves live in the linked documents.

Questions that are not decided are GitHub issues with the [`decision` label](https://github.com/kennedywee/flowfokus/issues?q=is%3Aissue+is%3Aopen+label%3Adecision). When one is decided, record the rule in its home document, add a row here, and close the issue.

## Accepted

| Decision | Home |
| --- | --- |
| `master` is the integration branch. Changes arrive by pull request. | [Working agreement](../AGENTS.md#git) |
| Drizzle schema (`apps/backend/src/db/schema/`) generates D1 SQLite migrations, verified in tests. | [Architecture](architecture.md#data-conventions) |
| Cloudflare Workers backend (`apps/backend`) with Hono, Effect TS, Drizzle ORM, D1, WorkOS AuthKit, Bun test. | [Architecture](architecture.md#technology) |
| The staff portal builds its components on ui-sdk, pinned to an exact beta version, with Tailwind CSS v4. Components keep the portal look through its own CSS and tokens. | [Portal README](../apps/portal/README.md#ui-components) |
| The staff portal has System, Light, and Dark themes. Dark keeps the Paper colours. The choice is a display preference in a cookie. | [Portal README](../apps/portal/README.md#ui-components) |
| The Paper file "Flowfokus Design" is the portal's design reference. It sets zinc colours, Geist and Geist Mono, a 6, 8, 10, 12 radius, and one icon set. The portal uses its own icons, not Hugeicons (closes #16). It replaces the 18 Nov rules in `docs/paper-redesign` (Figtree, neutral greys, grey table band). | [Portal design](../apps/portal/DESIGN.md#colors) |
| WorkOS owns identity and staff access. The backend owns business data and rules. | [Architecture](architecture.md#responsibilities) |
| Backend splits domains into operation-focused subfolders under `apps/backend/src/domain/`, with a 300-line Oxlint `max-lines` limit. | [Architecture](architecture.md#backend-code-layout) |
| Monorepo: Cloudflare Workers backend, React staff and member apps, Expo later. Bun workspace and mise. | [Monorepo](monorepo.md#layout) |
| `openapi.yaml` is the single source of API types. CI blocks breaking changes. | [Monorepo](monorepo.md#api-contract) |
| Trunk-based delivery. Staging runs the latest `master` and deploys on every merge. Production runs the latest stable tag, on a commit staging ran, and deploys only with approval. No release or environment branches. | [Release](release.md#flow) |
| One tag releases every app. Release candidate tags are optional and never reach production. | [Release](release.md#rules) |
| Each environment builds the same commit with its own Wrangler environment. Only names, routes, D1 bindings, variables, and secrets differ. | [Release](release.md#rules) |
| Staging hosts use a `staging-` prefix: `staging-api` and `staging-portal`, on the temporary domain `sewabro.com`. Staging has its own D1 database and WorkOS environment. | [Deployment](deployment.md#environments) |
| PR previews run on Boat: one sandbox per PR with the full local stack. Sign-in uses WorkOS Emulate, so a preview needs no redirect URI. | [Release](release.md#pull-request-previews) |
| Migrations stay backward compatible. No migration on boot. A D1 Time Travel bookmark is the backup before each migration. | [Release](release.md#deploy-steps) |
| Cloudflare D1 (SQLite). | [Architecture](architecture.md#technology) |
| Backend, staff portal, and gym sites run on Cloudflare Workers. | [Release](release.md#hosting) |
| Hosts: `api.flowfokus.com`, `portal.flowfokus.com` (staff), `<slug>.flowfokus.com` (gym site). | [Authentication](authentication.md#hosts) |
| TanStack Start is the BFF. Encrypted, host-only session cookie from the WorkOS TanStack Start SDK. Start calls Rails with Bearer tokens. Rails accepts Bearer tokens only. | [Authentication](authentication.md#design-tanstack-start-is-the-bff) |
| API areas by path: `/staff`, `/member`, `/public`. The gym is named by the `Flowfokus-Organization` header. Rails never reads host headers. | [Authentication](authentication.md#api-areas) |
| Workers send a shared secret. Rails trusts the forwarded client IP only with it. | [Authentication](authentication.md#worker-secret-and-client-ip) |
| Local staff authentication uses WorkOS Emulate in Docker with seeded fake identities. Live WorkOS staging remains an integration check. | [Local staff authentication](local-auth.md) |
| Local gym sites run on `<slug>.localhost`. | [Monorepo](monorepo.md#local-development) |
| Mobile, when built, uses WorkOS PKCE and Bearer tokens. | [Authentication](authentication.md#mobile) |
| `Organization` is the tenant, not `Account`. Branches are `Location`s. | [Identity](identity.md#organization) |
| One identity per person. Separate staff portal and member area. | [Identity](identity.md#staff-portal-and-member-area) |
| Apps are named `portal` (staff) and `site` (gym site: public pages, shop, member area). | [Monorepo](monorepo.md#layout) |
| Staff are WorkOS memberships. Customers are Rails `Member`s. | [Identity](identity.md#models) |
| WorkOS sync is verified, idempotent, and order-safe. | [Identity](identity.md#workos-sync) |
| WorkOS RBAC without Pundit. No local role tables. | [Authorization](authorization.md#permissions) |
| Permissions, tenant scope, and business rules are separate checks. | [Authorization](authorization.md) |
| Staff management through Flowfokus UI and WorkOS API. | [Authorization](authorization.md#staff-management) |
| Four-stage Benefit Delivery Cycle. Memberships first. | [Benefit Delivery Cycle](benefit-delivery-cycle.md) |
| Products have many immutable prices. | [Models](models.md#product-stage) |
| Start-inclusive, end-exclusive time boundaries. | [Models](models.md#shared-rules) |
| One membership per member by default. Renewal adds a period. | [Models](models.md#fulfillment-stage) |
| Counted and unlimited access in the first release. | [Models](models.md#entitlement-stage) |
| Partial payment allowed. Fulfill after full payment unless staff authorize. | [Workflows](workflows.md#purchase-and-fulfill) |
| Activation is configurable. Default is the purchase date. | [Workflows](workflows.md#purchase-and-fulfill) |
| Early renewal keeps the cycle. Renewal keeps the agreed price. | [Workflows](workflows.md#renew) |
| Programs (group classes, events, appointments) with dated occurrences. Not "listing" or "activity". | [Models](models.md#program-stage) |
| Product stays. A ticket is a product kind made from a program. Passes are a product kind too. | [Models](models.md#product-stage) |
| A program needs a ticket on sale before it can be published. Rails rejects publishing without one. A new program is created in five steps: kind, details, schedule, ticket, then review. Nothing is saved until the review step. | [Workflows](workflows.md) |
| A program has zero or more hosts. A host is an active staff member of the gym (`/staff/hosts`). Rails stores them in `program_hosts`; the API keeps `host_name` as the hosts' names joined with commas. The old `programs.host_name` column is ignored and a later release drops it. | [Workflows](workflows.md) |
| A booking always uses one entitlement. Program benefits cover every program, one kind, or selected programs. | [Workflows](workflows.md#book) |
| Members book and pay on the gym site. Online checkout holds the spot; the sale is created when payment succeeds. | [Workflows](workflows.md#buy-online) |
| One ticket purchase can book up to ten spots. The buyer holds the right; attendees are members or guests by name. Online buyers name only themselves and guests. | [Workflows](workflows.md#book) |
| Entitlements authorize access. Membership status alone grants no access. | [Models](models.md#entitlement-stage) |
| A right with no usage limit is unlimited. A right with no location is valid at every location. | [Models](models.md#entitlement-stage) |
| A sale line saves its purchased terms. Later catalog edits never change it. | [Models](models.md#purchase-stage) |
| Every sale takes a number from its organization's running counter, desk, online, and renewal alike. The sale stores the formatted number when it is created and never changes it. Settings set a prefix, a suffix, and the next number, which can only go up. A change applies to new sales only. Numbers are not reused, so a void leaves a gap. | [Models](models.md#purchase-stage) |
| A desk sale holds several memberships and passes, each price once and at most one membership. A pass with a limited use takes a quantity up to 10, which multiplies its uses. A ticket sells on its own. Payments belong to the whole sale, and fulfill, revoke, and void act on every line together. | [Workflows](workflows.md#purchase-and-fulfill) |
| A refund never changes access. Revocation is a separate action and ends only one sale's delivery. | [Workflows](workflows.md#refund-or-revoke) |
| A sale can be voided only before delivery, when it keeps no money. | [Workflows](workflows.md#refund-or-revoke) |
| Walk-in gym check-in left the scope on 21 November 2026 ([#81](https://github.com/kennedywee/flowfokus/issues/81)). Rails removed `/staff/check_ins`, the `check_ins:*` permissions, and the check-in lists in the overview and the member account. The `check_ins` table and `entitlement_usages.check_in_id` stay as history. The `gym_access` benefit stays in data, and no screen records a visit against it. The Check-ins CSV export, "Visit totals", and the override went with it. | [Workflows](workflows.md#mark-attendance) |
| A member links a sign-in with a one-time code that staff issue. A matching email is not enough. | [Identity](identity.md#member-customer) |
| Four default roles: Developer, Owner, Manager, Receptionist. Developer is Owner access plus `features:manage`, and no billing permission when one exists. Owners cannot grant Developer (closes #82). | [Authorization](authorization.md#implemented-permissions) |
| Feature flags: one state per organization, Off, Labs, or On. The list lives in Rails code, the state in PostgreSQL, and Rails decides what is in effect. Developer sets states in Settings, Developer, Features; staff with `settings:manage` turn Labs features on. The gym site is the first flag, `gym_site` (closes #82). | [Feature flags](feature-flags.md) |
| The staff portal sidebar has five pages: Calendar, Members, Sales, Programs, and Products. Home, Inbox, Agents, the Check-ins page, Reports, Integrations, and What's new left the scope on 21 November 2026. `/<org>` opens the first page the role can read, which is Calendar (`/calendar`; `/schedule` redirects to it). | [Frontend preview](frontend-preview.md) |
| The staff portal shell fills the screen, with a darker sidebar, a breadcrumb top bar, and the account control at the foot. The sidebar and ⌘K list only the pages a role can read. The location crumb shows on every page, including Calendar. | [Portal design](../apps/portal/DESIGN.md#redesign-foundation) |
| The redesigned screens share one set of parts (list table, filter bar, Display popover, row selection, groups, detail layout, hero, activity, background patterns, data marks) in `components/parts/`. Each screen issue moves a screen onto them; the older list toolbar, pager, and table state stay until then. A status mark always has a text label from Rails. | [Portal design](../apps/portal/DESIGN.md#shared-parts-issue-87) |
| The sale page title is the sale number alone, for example "#1058". Record payment (P) and Fulfill items (F) are in the page's section headers; Refund, Revoke access, and Void stay in its more menu. | [Portal design](../apps/portal/DESIGN.md#shared-parts-issue-87) |
| A product page lists its variants (Name, Length, Status, Price), and each variant row opens to show that variant's benefits. Edit product shows each variant's length and price, with its benefits under its row. Saving a new amount or length makes Rails archive the old price and add a new one in one request, because Rails never changes a price a sale may use. | [Portal design](../apps/portal/DESIGN.md#shared-parts-issue-87) |
| A product has one or more variants. Each variant owns its benefits and one current price (a ticket keeps several), and a price never moves to another variant. A sale line keeps the variant and its name, and a renewal sells the same variant. Archiving a variant archives its prices; a product keeps one live variant. A product has no benefits or prices of its own. The API only adds fields: product-level `benefits` and `prices` are deprecated, built from the variants, and kept for older clients. | [Models](models.md#product-stage) |
| Marking a booked member as here is on the Session details page only: the row's status mark, A, the row menu, and Check in on the floating bar over chosen rows. Rails has no bulk call, so the bar sends its single attend call once per row; attending a member who is already here changes nothing, so a retry or a stale page is safe. No-show waits for Rails. | [Portal design](../apps/portal/DESIGN.md#shared-parts-issue-87) |
| Calendar replaces Schedule at `/calendar`, with Day and Week views only: Paper has no Month frame. Hosts are the program's staff hosts, with a "No host" group. A session with several hosts shows under each one. An appointment says "Booked" or "Open", because Rails returns no booked member's name. The top bar has no Book member: it needs a session first. Host availability is [#99](https://github.com/kennedywee/flowfokus/issues/99). | [Portal design](../apps/portal/DESIGN.md) |

## Deferred

Waitlists, courses, staff calendars for appointments, recurring billing, and a native mobile app are not built. The Home, Inbox, Agents, Check-ins, and Reports pages are not built either. Walk-in gym check-in is not built: no screen or endpoint records a visit with no booking. Staff mark a booked member as here on Session details only.

Only the local test payment provider exists. A real provider waits on [#9](https://github.com/kennedywee/flowfokus/issues/9).

Custom gym site domains are not built. The BFF design already supports them. They need `OrganizationDomain`, domain verification, Cloudflare custom hostnames, a WorkOS redirect URI per domain (or a central callback with a handoff code), and a domain lookup in the host resolver. See [Authentication](authentication.md#custom-domains-deferred).
