# Working agreement

Start with `docs/README.md`. It lists every design document and its topic. Read `docs/architecture.md` and `docs/monorepo.md` before implementation. Then read the home document for the topic you change. Before you build on a question that is not decided, check the open GitHub issues with the `decision` label. `docs/decisions.md` lists the accepted decisions. Keep the agreed stack and domain terms.

## Writing

- Use short sentences and familiar words. Prefer active voice.
- Each topic has one home document. Link to it instead of repeating it.
- When a decision is made or changes, update its home document and `docs/decisions.md` together, and close its issue.
- Track work to do in GitHub issues. Do not add task lists to the docs. Docs hold agreed rules, decisions, and verification records.

## Git

- Branch from `master` and open a pull request. Do not push directly to `master`.
- Commit small, complete changes. Do not deploy.
- Do not erase unrelated work. Stage explicit paths.
- CI must pass before merge. It runs `bun run check` and checks for breaking API changes.

## Rails and data

- Rails owns business rules. Use models and Rails primitives. There is no default service layer.
- Use Rails `db/schema.rb`. Do not switch to `db/structure.sql`. Keep database protections reproducible through a fresh schema load.
- All tenant-owned queries must use the current organization. Verify linked records belong to that organization.

## Identity and access

- Local staff sign-in uses WorkOS Emulate in Docker. Do not require real WorkOS credentials for local work.
- Keep demo access opt-in, local-only, and disabled in production.
- Keep credentials on the server. No browser storage for access tokens.

## Local services

- Pin runtimes in `mise.toml`.
- Run supporting services in Docker. Do not install or start host PostgreSQL, Redis, or similar daemons for this project.
- Each app owns its Dockerfiles and image. Do not combine portal and site in one image.
- Keep database preparation explicit. Do not add a database setup service to Compose.
- Compose is for local development only. Keep PostgreSQL readiness, and verify app endpoints in smoke checks.
- Use explicit local container names: `flowfokus-<service>`, without numbered suffixes.
- Mount development source for Rails reloading and Vite hot updates. Code edits must not require rebuilding images.

## API and frontend

- Update the OpenAPI contract in `apps/server/openapi.yaml`. Run `bun run contract:types` to generate types. Check real API responses in request specs.
- Avoid breaking API changes. CI compares the contract with the latest stable tag, or with the base commit when no tag exists.
- Portal screens use Rails APIs where they exist. Label frontend sample data clearly, and replace it when the API lands. Keep `docs/frontend-preview.md` current.

## Verification

- Run relevant tests and builds. Use `bun run check`, or `bash scripts/check-docker` without host runtimes. `bun run check` runs RuboCop, Oxlint, Knip, custom lint tests (`test:lint`), `design:check`, contract checks, RSpec, web tests, typecheck, and build.
- `.githooks/pre-commit` runs `lint-staged` on staged files (`bun run prepare` enables it).
- With the apps running, run the smoke checks that cover your change: `smoke:auth`, `smoke:identity`, `smoke:session`, or `smoke:workflows`.
- Report failures and unverified deployment steps clearly. See [Lint and code checks](docs/monorepo.md#lint-and-code-checks).

## Scope

- Standalone passes, classes, events, reservations, waitlists, recurring billing, walk-in gym check-in, and a native mobile app are deferred. So are the Home, Inbox, Agents, Check-ins, and Reports pages. Do not build placeholders for them.

## UI design system

- Before UI changes, read `docs/design-system.md` and the target app's `DESIGN.md`. They record the existing visual decisions.
- Use semantic tokens and existing components. This keeps color meaning and interaction behavior consistent.
- Keep status labels tied to Rails responses. Payment, fulfillment, and access are separate facts.
- For screen reviews, use `.agents/skills/flowfokus-review-screen/SKILL.md`. It checks the app's real states and conventions.
- Run `bun run design:check` after styling changes. It catches color values added outside the token layers.
- Before you build a portal component, check the gallery at `localhost:4001/components`. When you add or change a component, update its entry in `apps/portal/src/features/components/registry.ts`.
- Every portal icon comes from the one set in `apps/portal/src/components/ui/icon.tsx`. Add a new icon to the Paper "Icons" page first. Do not add another icon library.
- Portal components are built on ui-sdk. Before you use ui-sdk, follow the `ui-sdk` skill if it is installed, and read `node_modules/@ui-sdk/react/docs/llms.txt`. Pages import the wrappers in `apps/portal/src/components/ui/`.

## Simplicity

- Give each screen one clear purpose. Use layout and action names to explain it.
- Cut taglines, instructional subtitles, routine helper text, and repeated secondary labels. Keep field labels, record facts, and errors.
- Do not explain a feature in UI text. A sentence that says what an action does, what a record will become, or how a screen works ("It stays in history as void, takes no payments, and cannot be fulfilled.") means the design is not clear. Fix the design instead: a clear title, action name, layout, or status. A confirmation needs only its question, the fields it requires, and the action.
- Prefer changes that make the app easier to use, the code easier to change, and the next agent's work easier to understand. Remove indirection instead of adding a framework.
- Keep Ruby, JS, and TS self-explanatory. Write no comments except non-suppression machine directives (`frozen_string_literal`, `@ts-expect-error`) and `WHY:` comments explaining non-obvious reasons. Inline lint disables (`rubocop:disable`, `rubocop:todo`, `oxlint-disable`, `eslint-disable`) are forbidden; fix offenses instead.
- Do not use `useEffect`. Compute derived values during render, handle side effects in event handlers or route loaders, use `useSyncExternalStore` for external subscriptions, or use React 19 ref cleanup callbacks for DOM bindings.
- Put live features in their domain folders. Keep sample data and simulated actions in `features/preview`.
- Use the existing stack and business rules. Simplicity must preserve permissions, tenant boundaries, accessibility, validation, and working features.

## Learning more about Effect

This repository uses the Effect Typescript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the
guide doesn't cover, search through the source code in `node_modules/effect/src`.
