# Monorepo

One repository holds the Rails API and every client app. All apps share one API contract. Each app builds on its own.

This design follows the [monorepo-release-lab](https://github.com/kennedywee/monorepo-release-lab) experiment. Release and deployment are in [Release](release.md).

## Layout

```text
flowfokus/
├── .githooks/      # Shared Git hooks (`bun run prepare` sets core.hooksPath)
├── apps/
│   ├── server/     # Rails 8 API. Owns openapi.yaml.
│   ├── portal/     # Staff portal (TanStack Start)
│   ├── site/       # Gym site: public pages, shop, member area (TanStack Start)
│   └── mobile/     # Member app (Expo). Deferred.
├── packages/
│   ├── api/                    # Generated API types and typed client
│   └── oxlint-plugin-flowfokus/ # Custom Oxlint rules and rule tests
├── docs/
├── knip.jsonc      # Unused file, export, and dependency config
├── oxlint.config.ts # Type-aware Oxlint configuration
├── package.json    # Bun workspace
├── bun.lock
├── mise.toml       # Pinned Ruby, Bun, and Node.js versions
└── mise.lock
```

| App | Users | Stack |
| --- | --- | --- |
| `apps/server` | All clients | Rails 8 API, RSpec |
| `apps/portal` | Staff | TanStack Start (React), TanStack Query, WorkOS AuthKit SDK, Tailwind CSS v4, ui-sdk, on Cloudflare Workers |
| `apps/site` | The public and members | Same as portal |
| `apps/mobile` | Members | Expo (React Native). Deferred with the native app. |

The **gym site** is each organization's member-facing website. It serves public pages, the shop, and a signed-in member area. One build serves every organization; the host decides which one.

Add a shared package only when two apps need the same code. Add a new app (for example, a desktop wrapper or a marketing site) only when there is a need.

JavaScript apps share one Bun workspace. Rails keeps its own `Gemfile`.

## How the apps connect

```mermaid
flowchart LR
  contract["openapi.yaml<br/>(API contract)"]
  server["apps/server<br/>Rails API"]
  types["packages/api<br/>types + client"]
  portal["apps/portal<br/>staff"]
  site["apps/site<br/>gym site"]
  mobile["apps/mobile<br/>members"]

  contract -- "checked by specs" --> server
  contract -- "generates" --> types
  types --> portal & site & mobile
  portal & site & mobile -- HTTPS --> server
```

- Every client calls the same Rails API. Web apps call it from their server code, never from the browser. See [Authentication](authentication.md#calling-rails).
- Clients hold no business rules. Only web app server code holds secrets: the WorkOS API key and the cookie password.
- Client validation only helps users fill forms. Rails validates every write.
- An organization ID sent by a client is not proof of access. Rails resolves the organization and actor on every request. See [Authorization](authorization.md).

## API contract

`apps/server/openapi.yaml` is the single source of API types. Never write API types by hand.

To change the API:

1. Edit `openapi.yaml` and the Rails code in one pull request.
2. Run `bundle exec rspec` in `apps/server`. Specs check real responses against the contract.
3. Run `bun run contract:types`. This regenerates `packages/api`. Commit the result.
4. Run `bun run typecheck`. This checks portal, site, and mobile against the new types.

CI repeats these checks. It also compares the contract with the last stable release tag. Without a tag, it compares with the pull request's base, or with the commit before a push. A breaking change, such as removing a field or a path, fails CI. Adding an optional field passes.

A planned break goes in `apps/server/openapi-allowed-breaks.txt`. Add one line with the method, the path, and the message oasdiff prints, with a comment that names the issue. `scripts/contract-diff` passes the lines in that file and fails on every other break. Remove the line after the change ships.

A new value in a response `enum` also fails CI, because an old client may not handle it. A value list that is meant to grow uses `x-extensible-enum` instead of `enum`. `ErrorCode` is such a list: clients must handle a code they do not know. Request specs check that every error code Rails returns is in the list. The generated types keep the known values, so the apps still catch typos. Keep `enum` for lists that requests send or that the apps map one by one.

What these checks cannot catch:

- Behavior changes that keep the same JSON shape.
- Old mobile versions still in use. The API must stay compatible with them.

## Configuration

- Portal and site read settings from Worker variables and secrets: the Rails URL and the WorkOS settings. The same build works in every environment.
- The browser calls only its own host. Start calls Rails from the server with a Bearer token.
- Mobile calls `api.flowfokus.com`. It compiles this URL into the build. Each environment needs its own mobile build.
- The server reads its settings from environment variables.

## Local development

```sh
mise install       # Ruby, Bun, Node.js from mise.toml
bun install
(cd apps/server && bundle install && bin/rails db:prepare)
```

Run each app in its own terminal:

| App | Command |
| --- | --- |
| server | `cd apps/server && bin/rails server` |
| portal | `bun run --cwd apps/portal dev` |
| site | `bun run --cwd apps/site dev` |
| mobile | `bun run --cwd apps/mobile start` |

In development:

- Portal and site call Rails at `http://127.0.0.1:4000`.
- Open a gym site at `http://<slug>.localhost:<site port>`, for example `chainsaw.localhost:4002`. Browsers send every `*.localhost` name to your machine. No `/etc/hosts` entries are needed.
- Browsers treat `localhost` as secure, so the `__Host-` session cookie works over plain HTTP.
- Staff sign-in uses WorkOS Emulate in Docker at `http://localhost:4100`. Remote development can use an explicitly allowed LAN or Tailscale host. See [Local staff authentication](local-auth.md). Live staging checks use separately registered WorkOS redirect URIs.

After changing a version in `mise.toml`, run `mise lock` and commit both files.

## Lint and code checks

Automated checks back up the enforceable rules from `AGENTS.md` and run in `bun run check`, CI, and `.githooks/pre-commit`:

- **Rails (`apps/server`)**: `bundle exec rubocop --parallel` runs `rubocop-rails-omakase`, `Style/DisableCopsWithinSourceCodeDirective`, and custom cops in `apps/server/lib/rubocop/cop/flowfokus/` (`NoServiceObjects`, `NoStructureSql`, `NoComments`, and `TenantScope`), with specs in `apps/server/spec/rubocop/cop/flowfokus_spec.rb`. Data movement in schema migrations is allowed, so no migration-data cop is enabled. Inline `# rubocop:disable` and `# rubocop:todo` directives are forbidden. `TenantScope` refuses bare queries (`Model.find`, `Model.where`, and similar) on tenant-owned models inside `staff/` and `member_area/` controllers; linked-record ownership belongs in model validations, composite foreign keys, and request specs.
- **JS and TS (`apps/portal`, `apps/site`, `packages/`)**: `bun run lint` runs `oxlint --deny-warnings` (0 errors, 0 warnings) with `oxlint.config.ts` (type-aware rules including `no-floating-promises`, `no-unsafe-*`, and `switch-exhaustiveness-check`) and custom rules in `packages/oxlint-plugin-flowfokus/index.js` (`no-external-icon-imports`, `prefer-ui-wrappers`, `no-browser-storage`, `no-preview-import-in-live`, `no-color-in-inline-style`, `no-comments`, `no-inline-disable`, `no-use-effect`, `client-calls-bff`, and `use-generated-api-types`). Rule tests run via `bun run test:lint`. Inline lint disables (`oxlint-disable`, `eslint-disable`, `biome-ignore`) and `useEffect` are forbidden.
- **CSS tokens and comments**: `bun run design:check` (`scripts/design-check.mjs`) rejects literal colour values and raw swatches in screen CSS and keeps CSS comments allowed so Paper layout references stay in stylesheets. `no-comments` and `Flowfokus/NoComments` apply to Ruby, JS, and TS only.
- **Unused code**: `bun run knip` uses `knip.jsonc` to catch unused files, exports, types, and workspace dependencies.
- **Pre-commit hook**: `.githooks/pre-commit` runs `lint-staged` against staged JS/TS files (`oxlint --deny-warnings`) and staged Ruby files (`scripts/rubocop-staged.sh`). Run `bun run prepare` once to set `git config core.hooksPath .githooks`.
- **Rules that stay prose**: judgment calls remain human and agent review items in `AGENTS.md`—including status labels tied to Rails responses, one clear purpose per screen, cutting routine helper copy, writing style, small complete commits, and verifying linked-record ownership in request specs.
