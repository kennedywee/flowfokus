# Working agreement

Start with `docs/README.md`. It lists the documents and their topics. Read `docs/architecture.md` before implementation. Then read the document for the topic you change. Before you build on a question that is not decided, check the open GitHub issues with the `decision` label. Closed `decision` issues record past decisions and their reasons. Keep the agreed stack and domain terms.

## Writing

- Use short sentences and familiar words. Prefer active voice.
- Docs describe the current system, briefly. Each file in `docs/` stays within 150 lines (`bun run docs:check`).
- Each topic has one home document. Link to it instead of repeating it.
- Record each decision in a GitHub issue with the `decision` label, using the Decision template. Write the outcome in the issue and close it. Change a doc only when a rule changes.
- Track work to do in GitHub issues. Put proof that a change works in its pull request. Do not add task lists, sprint plans, or verification records to the docs.
- If you find a bug outside your task, do not fix it. Use the `triage-bug` skill, then continue your task.

## Git

- Branch from `master` and open a pull request. Do not push directly to `master`.
- Commit small, complete changes. Do not deploy.
- Do not erase unrelated work. Stage explicit paths.
- CI must pass before merge. It runs `bun run check` and checks for breaking API changes.

## Rails and data

- Rails owns business rules. Use models and Rails primitives. There is no default service layer.
- Use Rails `db/schema.rb`. Do not switch to `db/structure.sql`. Keep database protections reproducible through a fresh schema load.
- All tenant-owned queries must use the current organization. Verify linked records belong to that organization.

## Cloudflare backend

- `apps/backend` will replace Rails. Read `apps/backend/README.md` before you change it. Rails stays the default until the cutover.
- Each gym's records live in its own Durable Object. Only shared identity, staff, and feature data belongs in the directory.
- Generate migrations with Drizzle. Do not use a migration that renames a rebuilt table.
- Money and capacity stay in the core tables. Forms only add facts to them.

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
- Portal screens use Rails APIs where they exist. Label frontend sample data clearly, and replace it when the API lands.

## Verification

- Run relevant tests and builds. Use `bun run check`, or `bash scripts/check-docker` without host runtimes. `bun run check` runs RuboCop, Oxlint, Knip, custom lint tests (`test:lint`), `design:check`, `docs:check`, contract checks, RSpec, web tests, typecheck, and build.
- `.githooks/pre-commit` runs `lint-staged` on staged files (`bun run prepare` enables it).
- With the apps running, run the smoke checks that cover your change: `smoke:auth`, `smoke:identity`, `smoke:session`, or `smoke:workflows`.
- Report failures and unverified deployment steps clearly. See [Lint rules](docs/development.md#lint-rules).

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
