---
name: Flowfokus public site
description: Light aluminum surfaces with graphite offer boards and clear access states.
---

## Overview

The public site serves public visitors and signed-in members. Lead with the business
name, schedule, offers, and account actions. Cut taglines, helper paragraphs,
and duplicate status panels. The current site uses light aluminum surfaces. The business name and offers come from the API. The staff
portal has its own visual system. Read [the system guide](../../docs/design-system.md).

## Colors

Raw OKLCH values live in `src/styles/primitives.css`. Semantic roles live in
`src/styles/tokens.css`; `src/styles.css` consumes them. Swatch names encode
the color coordinates and have no UI meaning.

Use `--ground`, `--plate`, and `--plate-sunk` for surfaces; `--ink`, `--ink-2`,
and `--ink-3` for text; `--edge` and `--edge-strong` for boundaries. Use
`--action`, `--action-hover`, and `--action-ink` for actions. `--focus` marks
keyboard focus. Keep graphite offer sections on `--board*` roles.

`--granted*`, `--denied*`, and `--due*` describe outcomes and attention. Pair a
lamp with visible status text. An offer benefit lamp describes an included
benefit; it does not prove that the visitor currently holds that entitlement.

## Typography

Use Barlow Semi Condensed for headings (`--font-legend`), the system sans stack
for body text (`--font-body`), and mono for data (`--font-data`). Body uses
`--step-0` (0.9375rem). Use the existing `--step-*` scale and fluid heading rules.
Keep prices, fixed terms, and purchase methods together in the offer.

## Layout

`.wrap` centers content with a maximum width of 68rem. `.opening`, `.board`,
`.locations`, and `.account` are existing page sections. The offer grid becomes
one column at 720px. Keep actions wrapping and member forms within the account
width. Use this app's `--space-*` scale; it differs from the portal scale.

## Elevation & Depth

Plates have thin edges and an inset highlight. Keep the price board dark and
flat. Use `--duration-hover` and `--duration-press` for button feedback.
Preserve the reduced-motion override.

## Shapes

Use `--radius` for plates and `--radius-control` for actions and inputs.
Lamps stay small and round. Do not apply the portal's radius system here.

## Components

This app uses CSS compositions in route components. It does not use the
portal's ui-sdk component wrappers. Custom screens are the one shared part:
both apps draw the simple parts from `packages/api/src/view-parts.tsx`, and
`src/styles/views.css` maps their token names to the roles of this site.

| Need | Existing pattern | States |
| --- | --- | --- |
| Action | `.button`, `.button--quiet`, `.button--large` | Hover, press, focus, disabled and `aria-busy` are styled. The caller owns pending text. |
| Outcome | `.status` plus labelled `.lamp` | Set `data-state` from the real result. Never rely on color alone. |
| Feedback | `.notice` with title/body | Use error, warning or success tone with the response and recovery step. |
| No records | `.empty` with `.empty__title` | Distinguish no offers from a failed business load. |
| Offer | `Offer` in `src/routes/index.tsx` | Lists API benefits, immutable prices, currency, and terms; parent owns empty offers. |
| Member account | `src/routes/account.tsx` | Handles sign-in/linking and account results. Preserve server ownership of access rules. |
| Page of an app | `Entries` in `src/routes/pages/$app.$page.tsx` | A table that scrolls inside its plate. Handles no entries, signed out, no account yet, and a failed load of the member's own entries. |
| Custom screen of an app | `PageView` in `src/views/` | Draws a [view](../../docs/views.md) with the kit in `kit.tsx`. Shows the tables of the page when the view fails. |
| Host/load failure | `HostMessage` in `src/routes/__root.tsx` | Keeps unknown hosts and unavailable business data distinct. |

Good: the home page reads `organization.online_payments` to select payment
copy. Bad: hard-coding “Pay online” for every business regardless of configuration.
Good: use `formatMoney` and the returned currency. Bad: divide every amount by
100 and prepend a fixed currency symbol.

## Do's and Don'ts

- Use semantic roles in screen CSS. Keep raw colors in the primitive file.
- Keep business names, availability, prices and access facts tied to API responses.
- Preserve loading, empty, failure and pending states at the request owner.
- Keep form labels, visible focus, keyboard navigation, and reduced motion.
- Keep the public site and staff portal visually distinct.
