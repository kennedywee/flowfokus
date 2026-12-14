# Monorepo

One repository holds the backend API and every client app. All apps share one API contract. Each app builds on its own.

This design follows the [monorepo-release-lab](https://github.com/kennedywee/monorepo-release-lab) experiment. Release and deployment are in [Release](release.md).

## Layout

```text
flowfokus/
├── .githooks/      # Shared Git hooks (`bun run prepare` sets core.hooksPath)
├── apps/
│   ├── backend/    # Cloudflare Workers API (Hono, Effect TS, Drizzle, D1). Owns openapi.yaml.
│   ├── portal/     # Staff portal (TanStack Start)
│   ├── site/       # Gym site: public pages, shop, member area (TanStack Start)
│   └── mobile/     # Member app (Expo). Deferred.
├── packages/
│   ├── api/                     # Generated API types and typed client
│   └── oxlint-plugin-flowfokus/ # Custom Oxlint rules and rule tests
├── docs/
├── knip.jsonc      # Unused file, export, and dependency config
├── oxlint.config.ts # Type-aware Oxlint configuration
├── package.json    # Bun workspace
├── bun.lock
├── mise.toml       # Pinned Bun and Node.js versions
└── mise.lock
```

| App | Users | Stack |
| --- | --- | --- |
| `apps/backend` | All clients | Cloudflare Workers, Hono, Effect TS, Drizzle ORM, D1 SQLite, Bun test |
| `apps/portal` | Staff | TanStack Start (React), TanStack Query, WorkOS AuthKit SDK, Tailwind CSS v4, ui-sdk, on Cloudflare Workers |
| `apps/site` | The public and members | Same as portal |
| `apps/mobile` | Members | Expo (React Native). Deferred with the native app. |

The **gym site** is each organization's member-facing website. It serves public pages, the shop, and a signed-in member area. One build serves every organization; the host decides which one.

Add a shared package only when two apps need the same code. Add a new app (for example, a desktop wrapper or a marketing site) only when there is a need.

All apps share one Bun workspace.

## How the apps connect

```mermaid
flowchart LR
  contract["openapi.yaml<br/>(API contract)"]
  backend["apps/backend<br/>Workers API"]
  types["packages/api<br/>types + client"]
  portal["apps/portal<br/>staff"]
  site["apps/site<br/>gym site"]
  mobile["apps/mobile<br/>members"]

  contract -- "checked by tests" --> backend
  contract -- "generates" --> types
  types --> portal & site & mobile
  portal & site & mobile -- HTTPS --> backend
```

- Every client calls the same backend API. Web apps call it from their server code, never from the browser. See [Authentication](authentication.md#calling-rails).
- Clients hold no business rules. Only web app server code holds secrets: the WorkOS API key and the cookie password.
- Client validation only helps users fill forms. The backend validates every write.
- An organization ID sent by a client is not proof of access. The backend resolves the organization and actor on every request. See [Authorization](authorization.md).

## API contract

`apps/backend/openapi.yaml` is the single source of API types. Never write API types by hand.

To change the API:

1. Edit `apps/backend/openapi.yaml` and the backend code in one pull request.
2. Run `bun run contract:types`. This regenerates `packages/api`. Commit the result.
3. Run `bun run --cwd apps/backend test`. Tests verify real responses and generated types.
4. Run `bun run typecheck`. This checks backend, portal, and site against the new types.

CI repeats these checks. It also compares the contract with the last stable release tag. Without a tag, it compares with the pull request's base, or with the commit before a push. A breaking change, such as removing a field or a path, fails CI. Adding an optional field passes.

A planned break goes in `apps/backend/openapi-allowed-breaks.txt`. Add one line with the method, the path, and the message oasdiff prints, with a comment that names the issue. `scripts/contract-diff` passes the lines in that file and fails on every other break. Remove the line after the change ships.

A new value in a response `enum` also fails CI, because an old client may not handle it. A value list that is meant to grow uses `x-extensible-enum` instead of `enum`. `ErrorCode` is such a list: clients must handle a code they do not know. The generated types keep the known values, so the apps still catch typos. Keep `enum` for lists that requests send or that the apps map one by one.

What these checks cannot catch:

- Behavior changes that keep the same JSON shape.
- Old mobile versions still in use. The API must stay compatible with them.

## Configuration

- Portal and site read settings from Worker variables and secrets: the API URL and the WorkOS settings. Each environment builds the same commit with its own Wrangler environment. See [Deployment](deployment.md#wrangler-environments).
- The browser calls only its own host. Start calls the backend from the server with a Bearer token.
- Mobile calls `api.flowfokus.com`. It compiles this URL into the build. Each environment needs its own mobile build.
- The backend reads its settings from Cloudflare Worker bindings (`EnvBindings`).

## Local development

```sh
mise install       # Bun and Node.js from mise.toml
bun run setup      # Starts WorkOS Emulate, installs deps, migrates and seeds local D1
bun run dev        # Runs backend (4000), portal (4001), and site (4002)
```

Or run each app on its own:

| App | Command |
| --- | --- |
| backend | `bun run --cwd apps/backend dev` |
| portal | `bun run --cwd apps/portal dev` |
| site | `bun run --cwd apps/site dev` |
| mobile | `bun run --cwd apps/mobile start` |

In development:

- Portal and site call the backend at `http://127.0.0.1:4000`.
- Open a gym site at `http://<slug>.localhost:<site port>`, for example `chainsaw.localhost:4002`. Browsers send every `*.localhost` name to your machine. No `/etc/hosts` entries are needed.
- Browsers treat `localhost` as secure, so the `__Host-` session cookie works over plain HTTP.
- Staff sign-in uses WorkOS Emulate in Docker at `http://localhost:4100`. Remote development can use an explicitly allowed LAN or Tailscale host. See [Local staff authentication](local-auth.md). Live staging checks use separately registered WorkOS redirect URIs.

After changing a version in `mise.toml`, run `mise lock` and commit both files.

## Lint and code checks

Automated checks back up the enforceable rules from `AGENTS.md` and run in `bun run check`, CI, and `.githooks/pre-commit`:

- **JS and TS (`apps/backend`, `apps/portal`, `apps/site`, `packages/`)**: `bun run lint` runs `oxlint --deny-warnings` (0 errors, 0 warnings) with `oxlint.config.ts` (type-aware rules including `no-floating-promises`, `no-unsafe-*`, `switch-exhaustiveness-check`, and a 300-line `max-lines` limit on non-test `.ts` files in `apps/backend/src/`) and custom rules in `packages/oxlint-plugin-flowfokus/index.js` (`no-external-icon-imports`, `prefer-ui-wrappers`, `no-browser-storage`, `no-preview-import-in-live`, `no-color-in-inline-style`, `no-comments`, `no-inline-disable`, `no-use-effect`, `client-calls-bff`, and `use-generated-api-types`). Rule tests run via `bun run test:lint`. Inline lint disables (`oxlint-disable`, `eslint-disable`, `biome-ignore`) and `useEffect` are forbidden.
- **CSS tokens and comments**: `bun run design:check` (`scripts/design-check.mjs`) rejects literal colour values and raw swatches in screen CSS and keeps CSS comments allowed so Paper layout references stay in stylesheets. `no-comments` applies to JS and TS only.
- **Unused code**: `bun run knip` uses `knip.jsonc` to catch unused files, exports, types, and workspace dependencies.
- **Pre-commit hook**: `.githooks/pre-commit` runs `lint-staged` against staged JS/TS files (`oxlint --deny-warnings`). Run `bun run prepare` once to set `git config core.hooksPath .githooks`.
- **Rules that stay prose**: judgment calls remain human and agent review items in `AGENTS.md`—including status labels tied to backend responses, one clear purpose per screen, cutting routine helper copy, writing style, small complete commits, and verifying linked-record ownership in tests.
