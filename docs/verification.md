# Verification

## Backend review fixes — 15 December 2026

A review of the Cloudflare backend found ten gaps against the Rails behavior. All are fixed and tested.

- Team: revoking an invitation checks that it belongs to the gym and that the actor could grant its role. Changing or removing a teammate checks that the actor holds every permission of the teammate's current role.
- Staff sign-in no longer re-creates a removed membership, and no longer overwrites a role or status that WorkOS synced.
- WorkOS events: a failed event answers 500 and is processed again on redelivery. An event older than the stored record, or for a deleted record, is ignored.
- Checkout: payment is refused before the sale when the time has ended or was cancelled. A paid checkout finishes its fulfillment on the next attempt.
- Capacity and refunds: D1 triggers refuse a booking past capacity and a refund past its payment, so two requests at once cannot both pass.
- Revoking access and cancelling a time each write in one D1 batch. A revoke after a partial revoke still ends live entitlements and future bookings.
- Rate limits are back on `/public/*`, `POST /member/link`, and `POST /member/checkouts`.
- `requireStaff` runs once per request.

Checks: 24 backend tests (7 new; three were confirmed to fail without the fixes), 56 site tests, 516 of 517 portal tests (the known local time zone label test), lint, Knip, typecheck, build, and `wrangler deploy --dry-run`. `smoke:auth`, `smoke:identity`, `smoke:session`, and `smoke:workflows` passed against the local stack. The migration with the triggers applied on local D1. Not deployed to staging.

## Concurrency fixes from Greptile — 15 December 2026

A Greptile review of the backend found eight gaps, mostly between two requests at once. All are fixed and tested.

- Cancelling one booking twice at once returns its use once. Cancelling a time uses set-based updates, so a roster larger than D1's 100 bound values cancels.
- A sale takes its number from the gym's counter inside the write batch, so two sales cannot share a number.
- D1 triggers refuse overlapping membership time, a second use of a link code, and moving a linked member to another sign-in. Membership delivery retries when another delivery wins first.
- A product or program save validates every nested field first, then writes in one batch. A rejected save changes nothing.
- Member search filters in SQL before the result limit.
- A late WorkOS deletion only falls back to a membership with no WorkOS ID.

Checks: 31 backend tests (7 new; six were confirmed to fail without the fixes), 56 site tests, 516 of 517 portal tests (the known local time zone label test), lint, Knip, contract check, typecheck, and build. Not deployed to staging.

A second Greptile review found five more gaps. All are fixed and tested.

- D1 triggers refuse a payment or a delivery on a void sale, a void after a payment or a delivery, and a booking on a cancelled time.
- Revoking a sale uses sale-scoped subqueries, so a sale with more than 100 entitlements revokes.
- Two requests with one `Idempotency-Key` at once: the losing request runs again and replays the saved result, or answers 409 for a different body.
- Sale lists and sale details read only the selected sales and their linked records, not the gym's whole history.

Checks: 35 backend tests (4 new; all four were confirmed to fail without the fixes), 56 site tests, 516 of 517 portal tests (the known local time zone label test), lint, Knip, contract check, typecheck, and build. Not deployed to staging.

## Staging on Cloudflare — 15 December 2026

Staging runs on `staging-api.sewabro.com` and `staging-portal.sewabro.com`, with remote D1 and WorkOS Staging. It was deployed by hand. See [Deployment](deployment.md#environments).

- `GET /up` and `GET /ready` return `200`. `GET /staff/memberships` without a token returns `401`. An unsigned `POST /webhooks/workos` returns `400`.
- The portal's `/` returns `200`. `/sign-in` redirects to WorkOS AuthKit with the staging callback URL.
- Google sign-in through AuthKit worked on the earlier `portal.sewabro.com` host. Signed WorkOS webhooks synced a user and an owner membership into remote D1.
- On the `staging-` hosts, a full sign-in and a real webhook delivery worked after the URLs moved.
- Direct sign-in with a pending invitation shows "No staff access yet" ([#152](https://github.com/kennedywee/flowfokus/issues/152)).

## Group tickets and retry-safe setup — 3 November 2026

- Server: 360 RSpec examples, 0 failures. New specs cover desk and online group sales, members and guests, all-or-none holds, a group that no longer fits, an attendee who already has a spot, cancelling one spot, guest-only purchases, and replayed program and ticket price writes. RuboCop is clean.
- Portal: 110 tests pass. Site: 56 tests pass. Both apps typecheck and build. Generated types match the contract.
- Browser (T3 preview): staff sold Ben Tan three Yoga Flow spots for Ben, Chloe Lim, and guest Sara Lee, took cash, and delivered. The roster showed all three, the guest tag, and "Booked by Ben Tan". On the gym site Mei bought two spots for herself and guest Tom Wong, left the payment page, returned through "Continue paying", and paid. Her account listed both spots. Staff added a program through the dialog with an idempotency key.
- Note: the running Rails process had to be restarted after the migration, because it kept the old column list.

## Programs, bookings, and online checkout — 3 November 2026

Scope: programs, occurrences, bookings, passes, tickets, and online checkout with the local test provider. See the [design](superpowers/specs/2026-11-03-programs-and-bookings-design.md).

### Automated checks

- Server: 349 RSpec examples, 0 failures, with every documented success response checked against `openapi.yaml`. New request specs cover programs, weekly times in the gym's time zone, tickets, desk and member bookings, capacity, cancellation, attendance, revocation, online checkout holds, expiry, idempotency, free tickets, permissions, and tenant isolation. The production boot spec refuses `FLOWFOKUS_TEST_PAYMENTS=true`.
- RuboCop: no offenses. Generated types match the contract.
- Portal: 108 tests pass. Site: 56 tests pass. Both apps typecheck and build.

### Browser workflow

The T3 preview browser ran the Docker stack with `FLOWFOKUS_TEST_PAYMENTS=true` and the WorkOS emulator:

1. Staff signed in as the demo owner, added the program Spin Express, four weekly times, and a Drop-in ticket price.
2. From a time's roster, staff sold Aisyah Rahman a ticket, recorded cash, and delivered it. The roster showed her booking; staff marked her present.
3. Staff added the pass Spin 5-Pack with a program benefit for Spin Express only. The program page listed it under "Also books it".
4. Mei Lim signed in on `chainsaw.localhost:4002`, bought the 10-Class Pass online, and paid on the test page.
5. Mei booked the last Spin Express spot with the pass. The schedule then showed the time as full.
6. Mei bought a Deadlift Seminar Early bird ticket online. The checkout held the spot; payment confirmed the booking. The portal showed the online sale with no staff actor or location.
7. Mei cancelled the Spin booking on her account page. The pass showed 10 of 10 again.
8. Staff cancelled the seminar time with a reason. Mei's booking was cancelled.

Desktop and 390-pixel phone layouts were checked for the site schedule and the portal roster.

### Limits

Only the local test provider exists. No card processor, webhook, or provider refund is built. A real provider needs a decision and credentials. Refunds remain records; they move no money.

## First-release workflows — 1 November 2026

Local Docker stack with WorkOS Emulate. Nothing was pushed, tagged, or deployed.

### Checks completed

- `bash scripts/check-docker` passes: 315 Rails examples, OpenAPI coverage of
  every success response, generated types, 107 portal tests, 56 site tests,
  type checks, both Worker builds, and Worker artifacts.
- `bun run contract:check` and `bun run test:tooling` pass.
- `bun run smoke:workflows` passes twice in a row against Rails and the
  emulator with real emulator tokens. It covers the catalog, early delivery,
  payments, refunds, check-in denial and override, renewal at an archived
  price, revocation, void, locations, settings, the team through WorkOS,
  member linking, the member account, staff and member isolation, and the report.
- `smoke:auth`, `smoke:identity`, and `smoke:session` still pass.
- Browser checks, signed in through the emulator:
  - Owner: add an offer with two benefits, add a price, take it off sale,
    archive it, and edit the offer. The gym site showed the offer, then hid it.
  - Renew a member, pay, and deliver. The new period starts where the last one ends.
  - Deliver early with a required reason; refund within the payment; revoke
    access; void an unpaid sale.
  - Settings: add a location (duplicate names refused), change the time zone,
    and unpublish the gym site (404), then publish it again.
  - Team: invite, revoke, and change a role through WorkOS. The webhook that
    followed changed nothing more.
  - Let a denied member in with a reason. The history keeps both attempts.
  - Reports show real weekly figures.
  - Receptionist: no catalog actions, and the Team section names the missing permission.
- Member, on `chainsaw.localhost:4002`: sign in as `member@example.com`, refuse a
  wrong code, link with the desk code, see the membership, visits left, visit,
  and payment, then sign out.
- HTTP checks on the gym site: GET `/sign-out` gives 405, a cross-site sign-out
  POST gives 403, PUT gives 405, unknown server functions give 404, and sign-in
  on a reserved or unknown host gives 404. The site's browser bundle contains
  no token code.
- The jobs container processed a planted stuck WorkOS event within one pass.

### Not verified

- Layouts at 390 pixels for the new screens. The preview tab used for these
  checks could not change its width.
- Live WorkOS, Cloudflare Workers, the VPS, and GitHub-hosted CI. They still need
  credentials.

### Implementation limits

Where `decisions.md` is still open, the build takes the narrowest rule and says
so in the topic documents: partial refunds per payment that never change
access, revocation of one delivery, voids only before delivery with no money
kept, a staff-issued one-time link code, and a one-visit check-in override.
Manual grants of new rights, organization creation, and the sample
Notifications screen are not built.

## Local WorkOS identity sync — 22 October 2026

Opus implemented the Rails sync. Coordinator review and follow-up fixes covered
concurrent creation, token observation, deletions, reconciliation, and API
compatibility. The local Docker stack is the verified webhook setup. Nothing
was pushed or deployed.

### Checks completed

- All 231 Rails examples pass in Docker. Coverage includes actual webhook
  response contracts, raw-body signatures, body size limits, duplicates,
  reordered events, equal-version conflicts, retained history, tenant links,
  missed user deletions, partial API failures, and concurrent identity writes.
- Real parallel transactions cover both unique-index and validation races on
  first user creation. A separate regression proves a deletion arriving before
  the first insert leaves the user deleted. Removing the fixes reproduces the
  failures. Old token observation cannot restore removed staff memberships.
- A fresh schema load preserves the event ledger constraints and immutable
  routing fields. The trigger update has a reversible migration. Rails keeps
  `db/schema.rb`.
- RuboCop passes across 103 files. Brakeman reports no warnings or errors.
- All 104 portal tests, 42 site tests, and 3 tooling tests pass. Generated types
  match OpenAPI. API, portal, and site type checks pass. The contract comparison
  against `2005249` reports no breaking changes. Webhook error codes have their
  own schema, so older endpoint response enums stay unchanged.
- Both Cloudflare Worker bundles build. Artifact checks pass after local
  environment files are removed. The existing Vite CSS source-map warning
  remains.
- The production Rails image builds. The image check confirms it boots without
  a database, rejects demo mode, and refuses protected demo requests.
- `bun run smoke:identity` passes against the running emulator and Rails. It
  creates a staff identity without Rails seeds, applies name and role changes,
  rejects a bad signature, accepts duplicate delivery, and preserves removal
  despite an old token. After cleanup, the ledger has 14 processed events and
  no pending or failed events.
- `bun run smoke:auth` and `bun run smoke:session` pass. The existing membership
  sale, payment, access delivery, check-in, organization switching, refresh, and
  revoked-session checks remain successful.
- A separate outage check disabled the local webhook, created a user and
  membership, and imported them through `workos:reconcile`. A repeated import
  preserved one membership. Deleting the remote user while delivery stayed
  disabled, then reconciling, marked the local user deleted and rejected their
  old token with 401. The webhook was enabled again afterward.
- Rails liveness and readiness, the portal, and the gym site at
  `chainsaw.localhost:4002` answer successfully. Compose configuration, shell
  syntax, and JavaScript syntax checks pass.

### Host processes and release limits

The host-mode script points the emulator at the Docker host gateway and allows
that development host in Rails. Rails answered on localhost during the host
probe, but the emulator's gateway request failed with
`The operation was aborted due to timeout`. Host-mode webhook delivery is not
verified on this machine. The Docker setup was restored. No host firewall
settings were changed. Host developers can use explicit reconciliation or
configure container-to-host access. See [WorkOS identity sync](workos-sync.md).

Real WorkOS, cloud deployment, and GitHub-hosted CI remain unverified. The
in-process job adapter can lose queued jobs on restart; the event ledger and
explicit retry command recover them. Automatic recovery scheduling remains
production follow-up work. Membership revocation takes effect when existing
tokens expire, plus five seconds of clock leeway. The production token lifetime
and required revocation delay remain open.

Deleted WorkOS gyms leave staff navigation but retain their Rails publication
setting. Closing a gym's public site needs a separate product policy. Staff
invitation screens, account profile forms, and member linking remain separate
work.

## Local staff authentication — 22 October 2026

Local staff sign-in uses WorkOS Emulate 0.16.0 in Docker. Demo mode is off by
default. No live WorkOS account was used. Application changes are committed on
`master`; nothing was pushed or deployed.

### Automated and HTTP checks

- All 147 Rails examples pass in Docker, including real response contracts,
  JWT signature/issuer/expiry checks, permissions, organization isolation, key
  rotation, and the existing membership workflow.
- All 104 portal tests, 42 gym-site tests, and 3 tooling tests pass. Generated API
  types match OpenAPI. Shared API and both apps pass TypeScript checks.
- Both apps build their Cloudflare Worker bundles. Artifact checks find no local
  environment files after cleanup. Each app still has its own image.
- `bun run smoke:auth` passes against the running emulator and Rails: signed
  tokens, organization lists, role restrictions, cross-organization denial,
  organization switching, refresh rotation and replay convergence, revoked
  refresh rejection, and the full sale/payment/access/check-in workflow.
- `bun run smoke:session` passes against the running portal. A sealed cookie with
  a rejected access token and a valid refresh token exercises the SDK's refresh
  fallback. The portal saves the rotated token in an HttpOnly, host-only cookie,
  accepts that cookie on the next request, and requires sign-in after the refresh
  session is revoked. Responses use `private, no-store`; HTML contains no JWT.
- The production Rails image builds. `scripts/check-production-image` confirms
  production refuses demo mode and fails closed without authentication. A separate
  check confirms production rejects emulator issuer/JWKS URLs even when
  `WORKOS_VERIFIED=true` is supplied.
- Compose configuration and shell syntax checks pass. Supporting services run in
  Docker. Database preparation remains explicit.

### Browser checks

The T3 collaborative browser completed the following through the Docker portal:

1. Sign in as the seeded owner through the emulator's email/password pages.
2. Create a member, record an RM 80 sale, and record a cash payment.
3. Confirm delivery of the membership and open the member's access record.
4. Check in successfully. The counted entitlement changes from 8 visits left to
   7 visits left, with one usage recorded.
5. Sign out through the account menu and return to the signed-out page.
6. Sign in as the multi-organization manager and select Ironworks in WorkOS.
   The portal opens `/ironworks` directly, without a second organization chooser.
7. Switch to Chainsaw through the top bar. Returning to `/` opens Chainsaw directly.
8. Sign out and sign in from `/sign-in?returnTo=/ironworks/members`.
   Selecting Ironworks opens the Members page directly. Sign out again.
9. Repeat the manager flow through `http://100.89.45.88:4001`. The login page
   opens on that host at port 4100. The callback opens Ironworks Members on
   port 4001. Switching to Chainsaw and signing out keep the Tailscale host.
   The user also confirmed sign-in works from macOS through Tailscale.
10. Verify owner sign-in, a Members deep link, and sign-out still work on localhost.

The local portal and emulator share an explicit development host list. HTTP
checks accept localhost and the configured Tailscale address, reject an unlisted
host, and confirm forwarded host headers cannot change the callback. SDK tests
check the callback, PKCE cookie, logout return URL, and host-only session cookie
names. Production keeps the configured callback origin, including after sign-out.

The browser made no direct requests to Rails port 4000. No JWT appeared in the
page HTML or browser storage. The safe session server function returned the user
without tokens. Direct and encoded requests for SDK token server functions
returned 404. The production server-function manifest contains only portal
functions, and client assets contain no WorkOS SDK code.

HTTP checks reject GET sign-out with 405, a foreign-origin sign-out POST with
403, and a tampered callback with a redirect to the sign-in failure state.
The signed-out page and organization chooser fit a 390-pixel viewport without
horizontal overflow.

### Remaining verification

Real WorkOS staging, live webhook sync and reconciliation, member sign-in and
linking, cloud deployment, and GitHub-hosted
CI remain unverified or unimplemented. Production staff access remains gated by
`WORKOS_VERIFIED` in both the portal and Rails. The emulator tests do not replace
real-service verification.

The Vite CSS plugin still reports its existing source-map warning. Builds pass.

See [Local staff authentication](local-auth.md) for setup and fake accounts.

## Sprint 1 verification — 16 October 2026

Verified locally on 16 October 2026. Supporting services run in Docker. All application changes are committed directly to `master`.

### Checks completed

- `docker compose build server portal site`: three independent app images build.
- `docker compose run --rm server bin/rails db:prepare`: explicit database preparation completes.
- `docker compose up -d --build --wait`: local PostgreSQL, Rails, portal, and gym site start. The stack contains these four services. Only PostgreSQL has a local health check; app endpoints are verified separately.
- `bash scripts/check-docker`: Rails specs, frontend tests, generated API types, TypeScript checks, and both Worker builds pass inside containers.
- `bun run contract:check`: generated types match the committed OpenAPI contract.
- `bun run smoke`: public organization, member creation, sale retry, partial payments, payment retry, and fulfillment retry with one period and unused rights pass against the running API.
- `docker build -t flowfokus-server:candidate apps/server`: the production API image builds.
- The `worker-build` targets in `apps/portal/Dockerfile` and `apps/site/Dockerfile` build independently and contain no local environment files.
- `bash scripts/check-production-image flowfokus-server:candidate`: production rejects demo mode, boots without a database connection, and refuses protected requests when authentication is unavailable.
- Workflow syntax and shell checks pass. GitHub-hosted CI and release workflows have not been run.

The test run includes 97 Rails examples, 55 portal tests, 42 gym-site tests, and 3 tooling tests. Rails tests cover real response contracts, tenant isolation, permissions, immutable purchase history, partial payments, renewal ordering, concurrent writes, and entitlement usage.

### Database schema

The project uses `apps/server/db/schema.rb`. A fresh test database loads from this file. Tests confirm that composite foreign keys, check constraints, membership-period exclusion constraints, and all three immutability triggers survive the load. Fx manages trigger and function definitions. There is no `structure.sql`.

### Development reload

Local Compose mounts Rails source, both web apps' `src` directories, and the shared API client's source. A temporary controller edit appeared on the next Rails request. Temporary CSS edits appeared automatically in both browser tabs through Vite hot updates. All probe edits were reverted. The container IDs, images, and start times stayed unchanged during these checks.

Normal code edits need no image rebuild. Dependencies, Dockerfiles, and web configuration outside `src` still require a rebuild.

### Browser workflow

A real Chromium browser completed this sequence through the Docker portal:

1. Create a member.
2. Select an offer and record a sale.
3. Record manual payment.
4. Deliver the membership.
5. Open the member record and check in successfully.

The browser also checked the public gym offers, the unavailable member sign-in state, and a `404` for an unknown gym. Desktop and 390-pixel mobile layouts were inspected. Neither app had horizontal overflow. The browser made no direct calls to the Rails port, and the demo token was absent from rendered HTML.

The T3 preview snapshot timed out twice. Its alternate browser connector had no browser available. The checks used the installed local Playwright and Chromium instead.

### Release boundary

Nothing was pushed, tagged, published, or deployed. Manual payment records do not move money. Production staff and member authentication remains unavailable until WorkOS integration is completed.

The Vite CSS plugin reports a source-map warning. App builds pass; CSS debugging maps can be inaccurate.

An additional Claude API review could not complete because the provider rate limit was reached. The coordinating agent reviewed the authentication boundary, tenant queries, payment and fulfillment transactions, check-in locking, and schema protections. The completed tests and browser checks are the release evidence; no successful independent final review is claimed.

See [Deployment candidate](deployment.md) for runtime configuration, migration steps, and credentials required next sprint.

## Interface simplification — 3 November 2026

Removed instructional page/section subtitles, routine hints, the idle check-in
panel, numbered sale cards, large overview tiles, and the sidebar promotion.
Moved live check-in, reports, and settings views out of `features/preview`.
Kept current endpoints, permissions, validation, action consequences, and
real record metadata. The changelog remains a normal navigation link.

Passed: 166 web tests, five tooling tests, type checks, design checks, OpenAPI
type generation with no contract drift, both Worker builds/artifact checks,
and the local WorkOS session refresh/revocation smoke check. The build still
reports its existing non-blocking CSS source-map warning.

Live read-only browser checks covered ten authenticated staff screens and four
gym-site screens. They checked sale validation and dependent price choices,
empty check-in state, dialog label references, light/dark desktop/mobile sale
layout, no horizontal overflow in the inspected views, and no JavaScript errors.
The shell check confirms that the promotion, unused shortcut hint, and inert
account items are gone. No business records were changed by these browser checks.

Backend specs and the full payment, delivery, and override flows were not rerun.
No Rails code, database schema, API contract, or authentication rules changed.
Nothing was pushed or deployed.

## Portal redesign from Paper — 18 November 2026

Every staff portal screen except Reports now follows the Paper file "Flowfokus
Redesign": shell and chrome, Home, Members, Member details, New member, Sales,
Sale details, New sale, Check-ins, Schedule, Session details, Programs, Program
details, New and Edit program, Products, Product details, New and Edit product,
Settings, and the sign-in screens. Reports waits for its Rails endpoints.

The only Rails change was wording: three staff-facing messages now say
"fulfilled". No schema, OpenAPI contract, WorkOS role, or authentication rule
changed. Sign-in still uses the WorkOS page.

Passed on master after the last slice: 360 Rails specs, 260 portal and 56 site
tests, type checks, the design token check, the portal build, and
`smoke:session`. Each slice was also checked in the running Docker stack with
headless Chromium at 1440 and 390 pixels, in light and dark, through the real
flows it changed. The build still shows the known CSS source-map warning.

Not verified: real touch devices, screen readers, real WorkOS, forced server
failures for most "did not load" states, and roles the local data lacks.
Local test records from these checks remain in the development database.

What Paper shows and Rails cannot supply yet is listed in
[Rails gaps](paper-redesign/rails-gaps.md).

## Page removals — 21 November 2026

Home, Inbox, Agents, Check-ins, Reports, Settings Integrations, and What's new
left the portal. Rails lost `GET /staff/report`. Earlier records above that
name these screens or the report describe what was true on their date.

Passed: `bash scripts/check-docker` (364 Rails specs, 303 portal and 56 site
tests, type checks, builds, worker artifact checks), `bun run design:check`,
`bun run contract:check`, `bun run test:tooling`, `bun run smoke:session`
(now also checks that `/chainsaw` and removed URLs redirect to the schedule),
and `bun run smoke:workflows` (without the report step).

`bash scripts/contract-diff origin/master` passes with the planned break in
`apps/server/openapi-allowed-breaks.txt`. It fails with the line removed. It
also fails when the contract loses another path, `/staff/overview`, while the
line is present.

Browser checks, signed in through the emulator, at 1440 pixels in light and
dark and at 390 pixels: the sidebar, Ctrl K, the account menu, and the
Settings sections list only what stays. Seven removed URLs open the schedule.
An unknown URL still shows "Page not found". Check in works from a member page
and from Ctrl K, and a denied member opens the denial dialog. The phone tab bar
shows Schedule, Members, Sales, and More.

Not verified: roles other than Owner, real touch devices, and the phone tab bar
label height (the bar is 50px high and its labels clip at the bottom edge; the
CSS for this did not change).

## App shell — 21 November 2026

The portal frame follows the Paper "Window" frames: a rounded window on a
tinted frame, a darker sidebar with Calendar, Members, Sales, Programs, and
Products, a 52px breadcrumb top bar, and the account control at the foot. The
sidebar, the phone tab bar, and Ctrl K list only the pages a role can read.
`/<org>` and removed URLs open the first page the role can read.

Passed: `bash scripts/check-docker` (364 Rails specs, 312 portal and 56 site
tests, type checks, builds, worker artifact checks), `bun run design:check`,
`bun run contract:check`, `bun run test:tooling`, `bun run smoke:session`, and
`bun run smoke:workflows`.

Browser checks, signed in through the emulator, at 1440 pixels in light and
dark, at 1024 pixels, and at 390 pixels: the sidebar order, the current item on
list and detail pages, the breadcrumb, both switchers by keyboard, the account
menu with the theme choice, the collapse button, Tab through the sidebar, the
switchers, Search, and the page actions, N on the members list, one redirect
from `/<org>` and from a removed URL, and the main column scrolling inside the
window. Choosing another location keeps the new name on the label after the
save. Issue #64 did not reproduce: every server-function GET answers
`private, no-store`.

A temporary custom role with `members:read`, `purchases:read`, and
`products:read` (the emulator file was changed for the check and restored) saw
Members, Sales, and Products in the sidebar and in Ctrl K, two tabs on a phone,
and landed on Members from `/<org>`, `/<org>/reports`, and
`/<org>/settings?section=Integrations`.

Not verified: roles that can read nothing (the redirect to Settings is not run
in a browser; `startPage` has a unit test), real touch devices, the tablet and
phone shells beyond one page, and the phone tab bar label height (unchanged).

## Settings as a dialog — 21 November 2026

Settings opens as a dialog over the current page (issue #94). Built while
Paper was unreachable; the comparison with the Paper frames is
[#113](https://github.com/kennedywee/flowfokus/issues/113).

Passed: `bash scripts/check-docker` (345 Rails specs, 454 portal and 56 site
tests, type checks, builds, worker artifact checks), `bun run design:check`,
`bun run smoke:identity`, `bun run smoke:session`, and
`bun run smoke:workflows`. The workflow smoke check first failed on a stale
WorkOS membership in the local database; `bin/rails workos:reconcile` fixed
the data, and the check passed.

Browser checks, signed in through the emulator, at 1440 pixels in light and
dark and at 375 pixels: the account menu, Ctrl ,, a `?settings=` URL,
`/<org>/settings/staff`, `?section=Team`, and `/<org>?settings=roles` open the
right page; Escape, Close, and Back return to the page behind; 30 Tabs stay
inside the dialog; the search finds Appearance by "theme"; Appearance sets
dark and system; the time zone and the gym site's Public switch save to Rails
and show a toast above the dialog; New location and a staff row menu close
first on Escape; Aiman's role changed to Manager and back through Staff, and
Rails stored each role; Settings opens over New member with typed changes and
no discard prompt. As Receptionist, General and Gym site are view only,
Locations has no New location, and Staff and Roles show the lock line.

Not verified: a role that can read no page (no local role has that set, so
its redirects and the `?closed=true` close were not run in a browser), adding the first location over a new
program (the seed has locations), real touch devices, and the Paper frames.
