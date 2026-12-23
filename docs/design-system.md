# Design system

Read this page, then the target app's design file, before UI work: [portal](../apps/portal/DESIGN.md) or [public site](../apps/site/DESIGN.md). The source CSS and component code hold the exact values and props.

## Layers

| Layer | Portal | Public site |
| --- | --- | --- |
| Raw palette | `apps/portal/src/styles/primitives.css` | `apps/site/src/styles/primitives.css` |
| Semantic roles, type, space, radius, motion | `apps/portal/src/styles/tokens.css` | `apps/site/src/styles/tokens.css` |
| Components and the one icon set | `apps/portal/src/components/ui/` | CSS patterns in `apps/site/src/styles.css` |
| Blocks | `PageHead`, `Plate`, `StatusMark`, `ConfirmDialog`, and the shared parts in `components/parts/` | Opening, offer board, locations, member account |
| Rules and review | `AGENTS.md`, the app's `DESIGN.md`, `.agents/skills/flowfokus-review-screen/` | Same |

The portal follows the Paper file [Flowfokus Design](https://app.paper.design/file/01M7X4HENFQVWCFYKJH6A9QSXD/p-1-0): zinc colors in light and dark, Geist and Geist Mono, radius 6, 8, 10, and 12, and its own icon set. The public site keeps its own look and stays light.

## Component gallery

The portal shows every built component at `localhost:4001/components`, with live examples, code, and states. It runs in local development only and uses sample data.

- Check the gallery before you build a component.
- Entries live in `apps/portal/src/features/components/registry.ts`. Each example is one file in `features/components/examples/`.
- `registry.test.ts` fails when a file in `components/ui/` has no page.
- The gallery lists only code that exists. A design without code stays in Paper.

## Simplicity

- Each screen has one task. Layout, field labels, and action names carry it.
- No taglines, instructional subtitles, or routine helper text. If a screen needs an explanation, fix the grouping, order, or control.
- Keep record facts and the consequences of actions: prices, terms, dates, identity, permission limits, error recovery.
- Show dependent controls once their prerequisite is chosen. Show feedback after an attempt.
- Do not show controls that do nothing, or shortcuts that do not work.
- Real views live in their `features/<domain>` folder. `features/preview` holds sample features only, with a visible Sample data label.

## How to change a screen

1. Start with the app's existing blocks. Add a block only after several screens need it.
2. Choose semantic roles for the job, never a swatch.
3. Use the existing type, space, radius, and motion tokens. One-off geometry can stay local.
4. Keep loading, empty, failure, and pending states with the owner of the request. Keep the last confirmed facts apart from the action in progress.
5. Keep status words tied to API responses. Payment, fulfillment, and access are separate facts.
6. Review with the project skill, and run the checks below.

## Change the system

- A new color starts in the palette and gets a semantic role before a screen uses it.
- A new component variant must exist in code before a design file lists it.
- Update the app's `DESIGN.md` with the rule and its states.
- Flag an unresolved brand direction or business meaning. Routine layout choices need no approval.

## Checks

- `bun run design:check` rejects literal colors and raw swatches in screen CSS.
- Oxlint's `no-color-in-inline-style` rejects colors in TSX style props.
- These checks do not cover contrast, Tailwind arbitrary values, SVG assets, or whether a status is true. Review those.
- After UI changes, run `bun run typecheck`, `bun run test:web`, and `bun run build`.
