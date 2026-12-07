---
name: lint-the-lesson
description: "Turn a correction into a check, so no agent can make the same mistake again. Use when the user corrects a mistake an agent made: fix it, then add a RuboCop cop, oxlint rule, type or test that fails on it. Also use when the user asks to lint the lesson or to sweep for repeated mistakes."
---

# Lint the lesson

A correction written down as advice gets forgotten. The next agent opens one file, copies the nearest example, and makes the same mistake. Turn each correction into something that fails: a type error, a lint error, or a failing test.

## When the user corrects you

Do this on your own, as part of the task you are on. Handle only the mistake the user named.

1. Fix the mistake.
2. Choose the strongest check that can catch it (see "Choose the check").
3. Prove the check works: run it against the code you just fixed, before the fix. It must fail there.
4. Commit the check on its own, separate from the task's other changes.

If the rule is already written in `AGENTS.md` with nothing that enforces it, this is a repeat. Add the check now.

Don't sweep the repo for other mistakes here. Sweep only when the user asks for it.

## When the user asks for a sweep

The user asks by name: `/lint-the-lesson` in Claude Code, `$lint-the-lesson` in Codex, or "lint the lesson" in any agent. Look for mistakes that keep coming back.

1. Read recent commits, reverts, PR review comments and `AGENTS.md`.
2. Group the mistakes by kind. A kind counts once it has happened twice.
3. For the most frequent kinds, add a check as above, one commit each.
4. Reply with each kind, its evidence (commits or comments), the check you chose, and why a stronger one didn't work.

## Choose the check

Start at the top. Go down only when the level above can't catch the mistake.

1. **Remove the wrong way.** Delete the old helper, pattern or dead code that agents copy. Keep one way to do each thing.
2. **Make it a type error.** Change types so the wrong code doesn't compile.
3. **Make it a lint error.** Add a cop, an Oxlint rule, or a CSS check. Its message names the fix: the file, function or option to use instead.
4. **Make it a failing test.** Test the behaviour, not the implementation.
5. **Write it down.** Only for judgment calls that no check can catch. Add one short line to `AGENTS.md`.

When old code already breaks a new rule, fix the existing offenses directly (or autocorrect them) instead of suppressing them inline. Inline lint disables (`# rubocop:disable`, `# rubocop:todo`, `// oxlint-disable-next-line`, `// eslint-disable`) are forbidden in Flowfokus.

## Where checks go in this repo

**Ruby (`apps/server`): a RuboCop cop.**

- Write it in `apps/server/lib/rubocop/cop/flowfokus/<name>.rb` as `RuboCop::Cop::Flowfokus::<Name>`.
- Require it in `apps/server/lib/rubocop/flowfokus.rb` and enable it in `apps/server/.rubocop.yml`.
- Add `extend AutoCorrector` when the fix is mechanical.
- Add a `describe` block to `apps/server/spec/rubocop/cop/flowfokus_spec.rb`: the real mistake as the offense, its correction, and what stays allowed.
- For old code: `bundle exec rubocop -a --only Flowfokus/<Name>`, and fix any remaining offenses directly. Never add `# rubocop:todo` or `# rubocop:disable`.

**TypeScript (portal, site, and packages): an Oxlint rule.**

- Add it to `packages/oxlint-plugin-flowfokus/index.js`, with a failing and passing test in `packages/oxlint-plugin-flowfokus/index.test.ts`.
- Turn it on in `oxlint.config.ts` as `flowfokus/<name>`. Use `overrides` when it applies to one app only.
- For old code: fix all existing offenses instead of adding inline disable directives.

**CSS tokens and styles:**

- Add token checks to `scripts/design-check.mjs`, with test cases in `scripts/design-check.test.mjs`.

**Unused code (`knip.jsonc`):**

- Update `knip.jsonc` when adding new workspaces or entry files so `bun run knip` stays green.

**Run the checks:**

- `(cd apps/server && bundle exec rubocop --parallel)` and `(cd apps/server && bundle exec rspec spec/rubocop/cop/flowfokus_spec.rb)`
- `bun run test:lint` and `bun run lint`
- `bun run test:tooling` and `bun run design:check`
- `bun run knip`
- `bun run check`

The code you write for a check has no comments except `WHY:`, like all code in this repo.
