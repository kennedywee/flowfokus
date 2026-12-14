# Release

Flowfokus uses trunk-based delivery. `master` is the trunk. Staging runs the latest `master`. Production runs the latest stable tag. There are no release branches and no environment branches.

One Git tag releases every app in the [monorepo](monorepo.md). Only a stable tag reaches production, and only after a person approves it.

Built so far: CI, PR previews, candidate packaging, and a staging environment deployed by hand. Issue [#153](https://github.com/kennedywee/flowfokus/issues/153) tracks the deploy workflow and production. How to set up and configure an environment is in [Deployment](deployment.md).

## Flow

```mermaid
flowchart LR
  pr["Pull request<br/>CI, optional preview"] --> master["Merge to master<br/>CI"]
  master -->|"deploy workflow<br/>automatic"| staging["Staging<br/>latest master"]
  staging -->|"tag vX.Y.Z on a<br/>commit staging ran"| stable["Stable tag"]
  stable -->|"deploy workflow<br/>approval"| prod["Production<br/>latest stable tag"]
  stable --> mobile["Mobile workflow<br/>update or store build"]
```

| Environment | Runs | Deployed by | Data | WorkOS |
| --- | --- | --- | --- | --- |
| PR preview | The PR's commit | The `preview` label on a PR | Local D1 with demo data | Emulate |
| Staging | The latest `master` | Every push to `master`. No approval. | D1 `flowfokus-staging`, test gyms only | Staging environment |
| Production | The latest stable tag | A person, through an approval gate | D1 `flowfokus-production` | Production environment |

Staging and production differ only by a Git ref. Staging is a few commits ahead of production. To see what each one runs, see [Versions](#versions).

## Rules

- **A merge to `master` deploys staging only.** Nothing reaches production without a stable tag and an approval.
- **Production takes only commits that staging ran.** Tag the `master` commit that staging runs and that passed its checks.
- **Never move a tag.** Fix on `master`, let staging take the fix, then tag the next version.
- **Hide unfinished work behind [feature flags](feature-flags.md), not branches.** Code can run on staging while it is off for production gyms.
- **Same commit, different configuration.** Each environment builds the tagged commit with its own Wrangler environment. Code and lockfile are the same. Only Worker names, routes, D1 bindings, variables, and secrets differ. Mobile needs one build per environment.
- **Release candidates are optional.** A `vX.Y.Z-rc.N` tag packages a candidate for a check outside staging, such as a mobile build. Deploy and Mobile refuse candidate tags for production.
- **Deploy only what changed.** Choose apps in the Deploy workflow. A change in `packages/api` affects every client. When unsure, deploy all.

## Workflows

| Workflow | Trigger | Does | Built |
| --- | --- | --- | --- |
| `ci.yml` | Pull request, push to `master`. Skipped when only `docs/**` or `*.md` files change. | `bun run check`: lint, contract checks, backend, portal, and site tests, type checks, all app builds. Breaking-contract check on PRs. | Yes |
| `preview.yml` | PR with the `preview` label: label added or removed, push, reopen, close, `/preview` comment | Creates, updates, or deletes the [preview](#pull-request-previews) of the PR on Boat. The job holds one secret, a Boat API key that reaches preview sandboxes only. | Yes |
| `release.yml` | Push of a `v*` tag, or a manual run | Runs `bun run check`, checks the contract against the last stable tag, and packages the backend, portal, and site Worker builds, `openapi.yaml`, and a SHA-256 manifest as a workflow artifact. Deploys nothing. | Yes |
| `deploy.yml` | Push to `master` (staging). Manual with a stable tag and apps (production). | The [deploy steps](#deploy-steps). | No, [#153](https://github.com/kennedywee/flowfokus/issues/153) |
| `mobile.yml` | Manual: tag | Sends an EAS Update or submits a store build. | No |

## Deploy steps

The same steps run for both environments. Production adds the approval.

1. Production only: a required reviewer approves the run in the `production` GitHub Environment.
2. Check out the commit: the `master` commit for staging, the stable tag for production.
3. Install with `bun install --frozen-lockfile`. Build with `CLOUDFLARE_ENV=<environment>`.
4. Record a D1 Time Travel bookmark of the environment's database. This is the backup.
5. Apply D1 migrations with `wrangler d1 migrations apply <database> --remote --env <environment>`. The backend never migrates on boot.
6. Deploy the backend. Check `/up` and `/ready`.
7. Deploy the portal and the gym site.
8. Each Worker version carries the tag (or the short commit for staging) as its version tag, and the commit as its message.

### Rollback

`wrangler rollback --env <environment>` restores the previous version of a Worker. Deploying the previous tag again does the same through the normal steps.

A rollback does not undo migrations. Keep migrations backward compatible: add first, remove in a later release. The previous Worker version and old mobile apps must still work with the new schema. If a migration changed data and must be undone, restore the D1 bookmark from step 4. A restore loses every write made after the bookmark.

### Manual data preparation

When a migration can fail on existing production rows (for example, a new check constraint):

1. **Inspect** production with a read-only query.
2. **Decide** per finding: permit, repair, or block.
3. **Repair** approved rows in one D1 batch. Save the output. A repair is not a migration.
4. **Verify** again, and once more right before deployment.
5. **Approve** the deploy with a link to the record.

Staging data cannot prove that production is ready. Only an inspection on production can.

## Hotfix

Production runs `v1.0.0`. `master` has work that cannot ship yet.

1. Branch from the production tag: `git switch -c hotfix/v1.0.1 v1.0.0`.
2. Fix the bug and run the relevant checks.
3. Tag `v1.0.1` and push the branch and tag. Deploy the tag to production through the Deploy workflow.
4. Merge the hotfix branch back into `master`. Staging takes the fix with that merge.

`v1.0.1` contains `v1.0.0` plus the fix, and none of the newer `master` work.

## Versions

| Number | Example | Use |
| --- | --- | --- |
| Repository tag | `v1.1.0` | The release of every app. No per-app tags. |
| Worker version tag | `v1.1.0`, or the short commit on staging | Shows which release an environment runs: `wrangler deployments list --env <environment>`. |
| Mobile store version | `1.1.0` | Tag without `v` and `-rc.N`. Stores reject `-rc`. |
| Mobile build number | `42` | Set by EAS for each store upload. Not a release tag. |
| Mobile runtime version | fingerprint | Decides which installed builds can take an EAS Update. |

## Hosting

| App | Runs on | Staging host | Production host |
| --- | --- | --- | --- |
| `apps/backend` | Cloudflare Worker with D1 | `staging-api.sewabro.com` | `api.flowfokus.com` |
| `apps/portal` | Cloudflare Worker with static assets | `staging-portal.sewabro.com` | `portal.flowfokus.com` |
| `apps/site` | Cloudflare Worker with static assets | Not deployed | Route `*.flowfokus.com/*` (custom domains later) |

Staging uses the temporary domain `sewabro.com`. Staging hosts start with `staging-`, so they read as staging and stay one subdomain level deep for Cloudflare's free certificate.

The Workers call the backend at the API host. The mobile app and WorkOS webhooks use the same host. Custom gym domains, when added, need Cloudflare custom hostnames with certificates.

The `portal.flowfokus.com` custom domain takes precedence over the wildcard route, so the site Worker never serves the portal host. Reserved slugs keep `api`, `portal`, and `www` away from gyms.

Use the Workers Paid plan in production. The Free plan's daily request cap and per-request CPU limit are too low for server rendering.

## Pull request previews

A PR with the `preview` label gets a preview: one [Boat](https://boat.dev) sandbox that runs the local stack from that PR. WorkOS Emulate runs in Docker. The backend, portal, and gym site run with `bun run dev` on a local D1 database with the local seed.

Each preview is a virtual machine of its own, named `flowfokus-pr-<number>`. It holds demo data and fake users only. It needs no production secret and no WorkOS redirect URI.

| Event | Result |
| --- | --- |
| The `preview` label is added, or the PR is reopened with it | A new sandbox. Build, prepare the database, start the stack. About 4 minutes. |
| A push while the preview runs | The sandbox takes the new commit. Images are rebuilt only when a file inside an image changed. |
| A push while the preview sleeps | The sandbox stays asleep. The comment says so. |
| 30 minutes after the last deploy | Boat stops the sandbox. It costs nothing while it sleeps. The disk and the database stay. |
| A `/preview` comment from someone who can write to the repository | Wakes the sandbox and takes the latest commit. About 1 minute. |
| The label is removed, or the PR is closed | The sandbox is deleted. |

The workflow keeps one comment on the PR with the state and the portal link. The link is a Boat link with an access token, see [Access through a Boat link](local-auth.md#access-through-a-boat-link). On a public repository, anyone who reads the comment can open a running preview.

Rules:

- **Staff portal only.** The gym site selects the gym from its host name, and a Boat link has no place for one.
- **The label is the switch.** GitHub lets only people with triage access set it. A PR from a fork gets no preview.
- **Sleep is on a timer.** Boat counts from the last deploy or wake, not from the last request.
- **No more than 5 previews run at once.** When a sixth starts, the oldest one is stopped.
- **A nightly clean-up** deletes sandboxes whose PR is closed, has lost the label, or has slept for more than 7 days. It touches only names that start with `flowfokus-pr-`.

`scripts/preview` holds the logic. The workflow only chooses the command. A PR whose branch does not hold the script uses the copy on `master`. GitHub keeps only the newest queued run for a PR, so each run checks the sandbox it finds: a new label or a reopen deletes any old sandbox first, and `/preview` on a PR without the label deletes it. Built so far: the label, the push, the delete, and the `/preview` comment. GitHub runs a comment from the workflow on `master`, so a change to the wake cannot be tried from its own PR. The limit of 5 and the nightly clean-up are tracked in [#52](https://github.com/kennedywee/flowfokus/issues/52).

## Mobile delivery

| Change | Ships as |
| --- | --- |
| TypeScript only: screens, text, API calls, fixes | EAS Update to installed builds with the same runtime version |
| Native: modules, SDK upgrade, permissions, icons, native config | New EAS build and store submission |

Submitting is not releasing. A person releases the build in the store, often as a staged rollout. Users update over weeks; some never do. The API must keep working for older versions.
