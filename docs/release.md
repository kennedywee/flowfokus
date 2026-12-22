# Release

Production is not deployed yet. A [staging copy](#staging) of the Cloudflare backend runs. CI and candidate packaging run today. Registry publishing, the deploy workflow, and live WorkOS checks wait for credentials ([#25](https://github.com/kennedywee/flowfokus/issues/25), [#26](https://github.com/kennedywee/flowfokus/issues/26), [#27](https://github.com/kennedywee/flowfokus/issues/27)).

## Flow

```mermaid
flowchart LR
  pr["Pull request<br/>CI, optional preview"] --> master["Merge to master<br/>CI only"]
  master --> rc["Tag vX.Y.Z-rc.N"]
  rc -->|"fix on master, next rc"| rc
  rc --> stable["Tag vX.Y.Z<br/>same commit"]
  stable --> deploy["Deploy, with approval"]
```

- `master` is the integration branch. Changes arrive by pull request. Merging runs CI only and never deploys.
- One tag releases every app. There are no per-app tags.
- Never move a tag. Fix on `master` and tag the next `rc`.
- A stable tag points at the tested candidate commit.
- Build once and promote the artifact. Only runtime configuration differs between environments. Mobile needs one build per environment.
- Candidates never reach production.
- Deploy only the apps that changed. A change in `packages/api` affects every client. When unsure, deploy all.

## Workflows

| Workflow | Trigger | Does |
| --- | --- | --- |
| `ci.yml` | Pull request, push to `master` | `bun run check` and the breaking-contract check. Skips changes to docs and Markdown only. |
| `docs.yml` | Changes to Markdown files | The docs check |
| `preview.yml` | The `preview` label, a push, a `/preview` comment | Creates, updates, wakes, or deletes the PR's preview |
| `release.yml` | A `v*` tag, or by hand | Runs the checks, builds each app once, and packages the server image, Worker bundles, contract, and a SHA-256 manifest. Deploys nothing. |

## Pull request previews

A PR with the `preview` label gets one [Boat](https://boat.dev) sandbox, `flowfokus-pr-<number>`, that runs the full Compose stack with demo data and WorkOS Emulate. It needs no production secret and no WorkOS redirect URI.

- Only people with triage access can set the label. Fork PRs get no preview.
- A push updates a running preview. A `/preview` comment wakes a sleeping one.
- Boat stops the sandbox 30 minutes after the last deploy or wake. Removing the label or closing the PR deletes it.
- The workflow keeps one PR comment with the state and the portal link. The link holds an access token.
- Previews cover the staff portal only. The gym site needs a host name per gym.
- `scripts/preview` holds the logic. A run limit and nightly clean-up are [#52](https://github.com/kennedywee/flowfokus/issues/52).

## Hosting

| App | Runs on |
| --- | --- |
| `apps/server` | Docker container on a VPS, at `api.flowfokus.com`. Only Cloudflare may reach it. |
| PostgreSQL | Reached through `DATABASE_URL` |
| `apps/portal` | Cloudflare Worker on `portal.flowfokus.com` |
| `apps/site` | Cloudflare Worker on `*.flowfokus.com/*`. The portal route takes precedence. |

Use the Workers Paid plan in production. Custom gym domains are deferred. They need Cloudflare custom hostnames, a WorkOS redirect URI per domain, and a verified domain record.

## Staging

The `staging` environment in each app's `wrangler.jsonc` runs `apps/backend`, the portal, and one gym site on Cloudflare. It uses a real WorkOS environment. It never takes test payments.

| App | Address |
| --- | --- |
| Backend | `staging-api.sewabro.com` |
| Portal | `staging-portal.sewabro.com` |
| Gym site | `chainsaw.staging-gym.sewabro.com` |

```sh
bunx wrangler d1 migrations apply DB --remote --env staging   # in apps/backend
bunx wrangler deploy --env staging                            # in apps/backend
CLOUDFLARE_ENV=staging bun run build                          # in apps/portal, then apps/site
bunx wrangler deploy -c dist/server/wrangler.json             # in apps/portal, then apps/site
```

Then run `organizations:migrate`. Secrets stay in Cloudflare. Remove local environment files from the outputs with `node scripts/worker-artifacts.mjs --clean` before you deploy an app.

## Deploy steps

1. A required reviewer approves.
2. Pull the image for the tag.
3. Back up the database with `pg_dump`. Keep the backup off the server.
4. Run `bin/rails db:migrate` in a one-off container. The server never migrates on boot.
5. Replace the server, and start a second process from the same image with `bin/rails workos:recover:watch`.
6. Check `/up`, `/ready`, and one public endpoint with `Flowfokus-Organization: <slug>`.
7. Deploy the portal and site Workers with the environment's variables and secrets.

Server secrets: `DATABASE_URL`, `SECRET_KEY_BASE`, `WORKER_SECRET`, and the WorkOS settings. The Workers get the same `WORKER_SECRET`. Never seed demo records in production.

**Rollback:** start the previous image and restore the previous Worker versions. A migration that changed data needs the backup.

**Migrations stay backward compatible.** Add first, remove in a later release. Old mobile apps and the previous server may still run against the new schema.

**`apps/backend` migrates per gym.** After its deploy, each gym migrates when it next wakes. Run `bun run organizations:migrate` with `BACKEND_URL` and `OPERATIONS_SECRET` to wake them all and list any that failed. Test one gym first with `bun run organizations:migrate <slug>`. The output has the Cloudflare restore point from before each gym's last migration. No command restores a gym from it yet. The [backend README](../apps/backend/README.md#change-the-schema) has the rules for migrations.

**When a migration can fail on production rows**, such as a new check constraint: inspect production with a read-only script, decide per finding, repair approved rows in one transaction, verify again right before the deploy, and link the record in the approval.

## Before the first release

- Verify AuthKit on Workers, CSRF checks, organization switching, refresh, revoked access, and webhook reconciliation against a real WorkOS environment. Then set `WORKOS_VERIFIED=true`.
- Add the `features:manage` permission and the Developer role in WorkOS. Give Developer only to Flowfokus staff.
- Agree the access token lifetime and how fast a revoked role must stop working ([#33](https://github.com/kennedywee/flowfokus/issues/33)).

## Hotfix

1. Branch from the production tag: `git switch -c hotfix/v1.0.1 v1.0.0`.
2. Fix the bug and run the checks.
3. Tag `v1.0.1` and push the branch and the tag.
4. Merge the hotfix branch back into `master`.

## Mobile

When the app exists: TypeScript-only changes ship as an EAS Update. Native changes need a new store build. The store version is the tag without `v` and `-rc.N`. Users update over weeks, so the API must keep working for older versions.
