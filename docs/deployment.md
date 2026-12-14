# Deployment

How to set up and configure a Cloudflare environment. The release flow and its rules (what reaches staging and production, rollback, hotfixes) are in [Release](release.md).

## Environments

| | Staging | Production |
| --- | --- | --- |
| State | Live. Deployed by hand. | Not set up. |
| Backend | `flowfokus-backend-staging` on `staging-api.sewabro.com` | `flowfokus-backend` on `api.flowfokus.com` |
| Portal | `flowfokus-portal-staging` on `staging-portal.sewabro.com` | `flowfokus-portal` on `portal.flowfokus.com` |
| Gym site | Not deployed | `flowfokus-site` on `*.flowfokus.com/*` |
| D1 database | `flowfokus-staging` | `flowfokus-production` |
| WorkOS | Staging environment | Production environment |

Staging uses the temporary domain `sewabro.com`. Today it runs as the Workers `flowfokus-backend` and `flowfokus-portal` with the D1 database `flowfokus`. Their top-level `wrangler.jsonc` settings point at the staging hosts until the environment blocks exist. Issue [#153](https://github.com/kennedywee/flowfokus/issues/153) tracks the move to the names above and the production setup.

## Wrangler environments

Each app's `wrangler.jsonc` keeps local development settings at the top level, and has an `env.staging` and an `env.production` block. A block sets the Worker name, the custom domain, the D1 binding, and the variables. Wrangler does not inherit `vars` or bindings into an environment, so each block repeats them. The backend's bindings are the D1 database and three rate limiters (`PUBLIC_RATE_LIMIT`, `MEMBER_LINK_RATE_LIMIT`, `MEMBER_CHECKOUT_RATE_LIMIT`). See [Worker secret and client IP](authentication.md#worker-secret-and-client-ip). Without a limiter binding, its route is not limited.

- The backend deploys with `wrangler deploy --env <environment>`.
- The portal and the site build with the Cloudflare Vite plugin, which reads the environment at build time. Build with `CLOUDFLARE_ENV=<environment> bun run build`, then deploy the output.
- Set secrets per environment with `wrangler secret put <NAME> --env <environment>`. Never commit a secret. Never deploy `.dev.vars`.

## Configuration

| Worker | Variables | Secrets |
| --- | --- | --- |
| Backend | `PAYMENTS_ENABLED` | `WORKER_SECRET`, `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_WEBHOOK_SECRET`, `WORKOS_VERIFIED` |
| Portal | `API_BASE_URL`, `WORKOS_REDIRECT_URI` | `WORKER_SECRET`, `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD`, `WORKOS_VERIFIED` |
| Site | `API_BASE_URL`, `SITE_BASE_DOMAINS`, `WORKOS_REDIRECT_URI` | `WORKER_SECRET`, `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD`, `WORKOS_VERIFIED` |

- `WORKER_SECRET` is the same on every Worker of one environment, and different between environments. It needs at least 32 characters. See [Worker secret and client IP](authentication.md#worker-secret-and-client-ip).
- `WORKOS_COOKIE_PASSWORD` needs at least 32 characters.
- `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, and `WORKOS_WEBHOOK_SECRET` come from the environment's own WorkOS environment. Staging never uses production WorkOS keys.
- Never set `FLOWFOKUS_ENV`, `FLOWFOKUS_DEMO_MODE`, or `FLOWFOKUS_TEST_PAYMENTS` on a deployed Worker. Without `FLOWFOKUS_ENV`, the backend runs as production: it refuses demo mode and ignores test payments.

The portal and the backend keep staff operations disabled until someone sets `WORKOS_VERIFIED=true` after the real WorkOS checks pass. Do not set this flag to bypass verification.

## Set up an environment

Do this once per environment. The examples use the staging hosts.

1. **Database.** Run `wrangler d1 create flowfokus-<environment>` and put the returned ID in the environment's D1 binding. Apply migrations with `wrangler d1 migrations apply flowfokus-<environment> --remote --env <environment>` from `apps/backend`.
2. **WorkOS.** In the environment's WorkOS environment:
   - Redirect URI: `https://staging-portal.sewabro.com/callback`, as the default.
   - Logout URIs: `https://staging-portal.sewabro.com/` (default) and `https://staging-portal.sewabro.com`.
   - CORS origin: `https://staging-portal.sewabro.com`.
   - Homepage URL: `https://staging-portal.sewabro.com/`. Only the dashboard can set it.
   - Webhook: `https://staging-api.sewabro.com/webhooks/workos`, with the `user.*`, `organization.*`, and `organization_membership.*` events.
   - Permissions and roles: the ones in `workos-emulate.config.yaml`.

   The WorkOS CLI sets most of these: `workos authkit redirect-uris set`, `workos authkit logout-uris set`, `workos authkit cors set`, and `workos webhook create`.
3. **Secrets.** Generate `WORKER_SECRET` and `WORKOS_COOKIE_PASSWORD`. Put every secret in the table above on each Worker.
4. **Deploy.** Deploy the backend first, then the portal and the site.
5. **Check.**
   - `GET /up` and `GET /ready` on the API host return `200`.
   - `GET /staff/memberships` without a token returns `401`.
   - An unsigned `POST /webhooks/workos` returns `400`.
   - The portal's `/` returns `200`, and `/sign-in` redirects to WorkOS with the environment's callback URL.
6. **First gym.** WorkOS sync only links gyms that D1 already knows. Create the organization in WorkOS. Add its `organizations` row, with its `workos_id`, to D1. Then invite the owner in WorkOS. The webhook syncs the user and the membership.

## Change a host

1. Change the custom domain and the URL variables in `wrangler.jsonc`, and deploy. Wrangler removes the old custom domain.
2. Set the WorkOS redirect URI, logout URIs, CORS origin, and homepage URL to the new portal host.
3. Change the webhook URL in place: `workos api /webhook_endpoints/<id> -X PATCH -d '{"endpoint_url":"…"}'`. This keeps the signing secret. A new webhook gets a new secret, and the backend would reject its events until `WORKOS_WEBHOOK_SECRET` changes too.
4. Sign in again. Session cookies belong to the old host.

## Candidate packaging

A `v*` tag or a manual run of **Build release candidate** (`release.yml`) runs the full check and packages the backend, portal, and site Worker builds, `openapi.yaml`, and a SHA-256 manifest as one workflow artifact. It needs no cloud credentials and deploys nothing.

## Before production

Verify these on staging with the real WorkOS environment before production takes live gym data:

- AuthKit sign-in on Workers, sign-out, and organization switching.
- CSRF checks on browser actions.
- Revoked access and role changes.
- Webhook sync and reconciliation.
- Member sign-in and member linking on the gym site.

Manual payment recording does not collect money from a bank or card processor.
