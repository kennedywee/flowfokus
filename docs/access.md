# Identity and access

WorkOS decides **who a user is and which staff permissions they hold**. The backend decides **which records they can reach and whether an action is valid**. The backend stores no passwords.

## Identity

- Every person has one WorkOS identity. The same person can be staff and a member, in one organization or several.
- **Organization** is the tenant, not "Account". A branch is a **Location**. The organization's slug is its public site subdomain: `chainsaw` serves `chainsaw.flowfokus.com`.
- **Staff** are users with an active WorkOS organization membership. The backend keeps a synced copy for lists and associations. Never use the copy to authorize a request.
- **Members** are customers of one organization. Staff can create a member without a login. Creating a member never creates a WorkOS membership.
- A person opens their member account with an email that WorkOS verified (`POST /member/join`). The backend asks WorkOS for it and never trusts an email in the request. A member with that email and no sign-in gets linked. With no such member, the person gives a name and becomes a new one. One user links to at most one member per organization. One email belongs to one member per organization ([#34](https://github.com/kennedywee/flowfokus/issues/34)).
- Members have no WorkOS role or membership. The same login can be staff and a member. Neither gives the other any access.
- Staff with `members:link` correct a member's name and email, and unlink a sign-in. Unlinking keeps the record and its history. That email stays out until staff change it or allow it again.

## Hosts and sessions

| Host | App | Users |
| --- | --- | --- |
| `api.flowfokus.com` | API (`apps/backend`) | Web app servers, mobile app, WorkOS webhooks |
| `portal.flowfokus.com/<slug>` | Staff portal (`apps/portal`) | Staff of every organization |
| `<slug>.flowfokus.com` | Public site (`apps/site`) | The public and members of that business |

Each web app is a TanStack Start app on Cloudflare Workers and is the BFF (backend for frontend) for its browser session:

- The WorkOS TanStack Start SDK keeps tokens in an encrypted, `HttpOnly`, host-only cookie: `__Host-hf_session` over HTTPS, `hf_session` over local HTTP. Never set `WORKOS_COOKIE_DOMAIN`.
- The browser calls only its own host. Server code calls the backend with `Authorization: Bearer <WorkOS access token>`. The browser never sees the token and never calls the backend.
- Browser actions post JSON to `/api/…` on the same host. `createCsrfMiddleware()` checks them. A catch-all route adds the token and forwards to the backend.
- The backend accepts Bearer tokens only, verifies them against the WorkOS JWKS, and sets no cookies.
- The web app Workers hold no business rules and no database access.
- Sign-out is a `POST`. It deletes the cookie and ends the WorkOS session for that host.
- Signed-in pages and API responses send `Cache-Control: private, no-store`.
- Mobile, when built, uses WorkOS PKCE, keeps tokens in secure storage, and calls `/member/*` with a Bearer token.

## API areas

The path names the area. The `Flowfokus-Organization` header names the business by slug. The backend never reads host headers, and a slug never grants access by itself.

| Path | Caller | Rule |
| --- | --- | --- |
| `/staff/*` | Portal Worker | The token's organization claim must match the slug. Otherwise `403`. |
| `/member/*` | Site Worker, mobile | Ignore staff permissions. Require a `Member` linked to the user in that organization. Otherwise `403 member_not_linked`. |
| `/public/*` | Site Worker | No token. Public data only. 300 requests per minute per client IP. |
| `/webhooks/*` | WorkOS | Signature check. |

- The Site Worker takes the slug from its host and forwards only `/member/*` and `/public/*`. The Portal Worker takes it from the URL and forwards only `/staff/*`.
- Workers set the `Flowfokus-*` headers themselves. They never copy them from the browser.
- Workers send `Flowfokus-Worker-Secret` and `Flowfokus-Client-IP`. The backend trusts the client IP only with a valid secret, and the secret never replaces the token. `WORKER_SECRET` needs at least 32 characters. To rotate it, set the old value as `WORKER_SECRET_PREVIOUS` for one deploy.
- Reserved slugs, such as `api`, `portal`, `www`, and `admin`, cannot belong to a business.

## Authorization

Every staff request passes three separate checks:

| Check | Question | Owner |
| --- | --- | --- |
| Permission | May this person try this action? | WorkOS RBAC, enforced by `requirePermission` |
| Tenant scope | Does the record belong to the current organization? | The business's own database, and queries that name the organization |
| Business rule | Is the action valid now? | Rules in `src/organization/domain/` |

- Member requests skip the permission check. They reach only the current member's records.
- WorkOS defines roles and permissions. The backend has no role tables.
- Scope every query on business records to the caller's organization. Never link records from different organizations.
- A permission in one organization grants nothing in another.
- A changed role takes effect when the Worker next refreshes the session. Until then the old token stays valid. How fast it must take effect is [#33](https://github.com/kennedywee/flowfokus/issues/33).

### Permissions

| Permission | Allows |
| --- | --- |
| `members:read`, `members:create` | List, view, and add members. View and change the entries of metaobjects. |
| `members:link` | Change a member's name and email, unlink or allow a sign-in |
| `products:read`, `products:create`, `products:update` | Read, add, and change offers, variants, benefits, and prices |
| `purchases:read`, `purchases:create` | List, view, and record sales |
| `purchases:fulfill`, `purchases:fulfill_unpaid` | Fulfill a paid sale; fulfill early with a reason |
| `payments:create`, `purchases:refund`, `purchases:void` | Record a payment, a refund, or a void |
| `memberships:revoke` | Revoke the access from one sale |
| `programs:read`, `programs:manage` | See programs and rosters; add and change programs, times, and ticket prices |
| `bookings:create`, `bookings:manage` | Book a member; cancel bookings and mark attendance |
| `settings:manage` | Change business settings, locations, metaobjects, and apps, turn Labs features on or off |
| `staff:manage` | Invite staff, change roles, remove access |
| `features:manage` | Set feature states |

Default roles: **Developer** (Owner plus `features:manage`, for Flowfokus staff only, and never a billing permission), **Owner**, **Manager**, and **Receptionist**. `workos-emulate.config.yaml` holds the exact local grants.

### Staff management

Flowfokus has its own staff screens. They call the WorkOS API, and WorkOS stays the authority. Before it calls WorkOS, the backend enforces:

- Nobody grants a role with a permission they do not hold. So an Owner cannot grant Developer.
- Nobody changes or removes a member whose role holds a permission they lack.
- Nobody changes their own role or removes themselves.
- At least one active member keeps `staff:manage`.

## Feature flags

- A feature has one state per organization: **Off**, **Labs**, or **On**. No row means Off.
- A feature is in effect when it is On, or in Labs and turned on by the organization.
- The list of features is in `apps/backend/src/directory/features.ts`. The backend decides what is in effect. The apps only read the answer.
- Developer sets states in Settings, Developer, Features. Staff with `settings:manage` turn Labs features on or off.
- Moving a feature out of Labs clears the organization's choice.
- Feature keys are an `x-extensible-enum`, so clients must accept unknown keys.
- `forms` decides whether the organization can define [forms](domain.md#forms).
- `objects` decides whether the organization can define [metaobjects](domain.md#metaobjects).
- `apps` decides whether the organization can build and use [apps](apps.md).
- `assistant` decides whether staff can use the [assistant](assistant.md). It also needs `apps`.
- `app_code` decides whether those apps can run [code](app-code.md).
- `site` decides whether the organization has a public site. When it is off, the backend does not serve the organization on `/public` and `/member`.

## WorkOS sync

The backend keeps local copies of WorkOS users and staff memberships, and the names of linked organizations. Sync matches records by WorkOS ID only, never by email.

- Webhooks are verified, saved in the `workos_events` ledger before processing, idempotent, and safe with duplicate, late, and out-of-order events.
- Older versions never overwrite newer records. Two events with the same version and different data record `version_conflict` and change nothing; reconcile the business to fix it.
- Sync never creates or links a business. Events for unknown organizations are ignored.
- Deletions keep local rows and history. A deletion marker stops an old event from restoring the record.
- Every five minutes the backend Worker retries lost and failed events, and syncs businesses whose last sync is more than six hours old. A sync reads everything from WorkOS first, so a failed read changes nothing.
- A removed staff member keeps access until their token expires.
