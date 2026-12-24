---
name: Flowfokus staff portal
description: Quiet operational UI with neutral surfaces and explicit state.
---

## Overview

Mode: Operate. Staff serve a customer at the desk. Each screen has one task.
Use a title, clear controls, and direct actions. Cut taglines, routine helper
text, and repeated labels. Keep facts and action consequences. The palette is
zinc, with dark and light surfaces, thin borders, and restrained status color.
The reference is the Paper file "Flowfokus Design". The live source is
`src/styles/tokens.css`, not the older public site style or a component library's
default theme. Read [the system guide](../../docs/design-system.md) first.

## Colors

Raw hex swatches live in `src/styles/primitives.css`. Their names identify the
value, not its purpose. Components use semantic roles in `tokens.css`. Paper's
tokens hold the dark values; the light values come from the light frames in the
same file, such as "Member details — Priya Nair · Light".

| Job | Token | Paper | Light | Dark |
| --- | --- | --- | --- | --- |
| Page | `--color-page` | `--background` | #FFFFFF | #09090B |
| Raised section, card | `--color-surface` | `--surface` | #FFFFFF | #18181B |
| Menu, dialog, popover | `--color-overlay` (= `--color-raised`) | `--raised` | #FFFFFF | #1F1F23 |
| Sidebar | `--color-sidebar` | window frame | #FAFAFA | #0C0C0E |
| Band, recessed group, key hint | `--color-well` | `--sunken` | black 4% | white 4% |
| Hover | `--color-hover` | `--hover` | black 3% | white 6% |
| Selected nav item | `--color-selected` | `--selected` | black 5% | white 10% |
| Divider | `--color-line` | `--border` | black 8% | white 10% |
| Stronger divider | `--color-line-strong` | `--border-strong` | black 14% | white 16% |
| Form control boundary (3:1) | `--color-field-line` | | #8B8B94 | #71717A |
| Main text | `--color-ink` | `--foreground` | #18181B | #F4F4F5 |
| Secondary text | `--color-ink-2` | `--muted-foreground` | #52525B | #A1A1AA |
| Muted text | `--color-ink-3` | `--subtle-foreground` | #6B6B74 | #8F8F98 |
| Marks and disabled only | `--color-ink-4` | `--subtle-foreground` | #8B8B94 | #71717A |
| Completed / attention / failure / information | `--color-good` / `--color-warning` / `--color-critical` / `--color-info` | `--success` / `--warning` / `--destructive` / `--info` | #18734B / #9A5B00 / #C62E28 / #245EAA | #5BBF8A / #E5B25D / #F0706A / #80B7F5 |

Muted text is not Paper's value in either theme. Paper's #71717A is 4.4:1 on
the light band and 3.7:1 on the dark surface, below the 4.5:1 that small text
needs. Light `--color-ink-3` is a step darker and dark `--color-ink-3` a step
lighter. Paper's value stays as the dark mark colour (`--color-ink-4`).

Contrast of text roles, measured on the rendered colours in the running portal
(the band is flattened onto the page). The status colours are also at least
4.9:1 on all four backgrounds in both themes:

| Role | Light: page / surface / raised / band | Dark: page / surface / raised / band |
| --- | --- | --- |
| `--color-ink` | 17.7 / 17.7 / 17.7 / 16.2 | 18.1 / 16.1 / 14.9 / 16.8 |
| `--color-ink-2` | 7.7 / 7.7 / 7.7 / 7.1 | 7.8 / 6.9 / 6.4 / 7.2 |
| `--color-ink-3` | 5.3 / 5.3 / 5.3 / 4.8 | 6.2 / 5.5 / 5.1 / 5.8 |

Each status has matching wash and line roles, made with `color-mix()` from the
status colour, so they follow both themes. Show a label and an icon with status
color. Chart series colors identify data series; they do not imply status. The
information color is also the focus ring and the link color (`--color-accent`
is an alias).

The primary button is a gradient (`--gradient-primary`), as in the Paper
frames: #303034 to #18181B with white text in the light theme, and #FFFFFF to
#DEDEE3 with dark text in the dark theme. It has a 1px light edge inside and
a soft drop (`--shadow-primary`). Other controls that need an ink fill (a
checked box, an avatar) use `--color-ink` and `--color-on-ink`.

`light-dark()` owns both theme values. Root `.light` or `.dark` overrides the
system choice. The theme variables in `src/styles.css` bridge these roles;
`--accent` there means neutral hover, not an accent color.

## Typography

Use Geist Variable for text and Geist Mono Variable for identifiers and code
(`--font-sans`, `--font-mono`), both loaded from `@fontsource-variable` in the
root route. Money, times, counts, and IDs use equal-width figures
(`font-variant-numeric: tabular-nums`) so they line up. Use the existing `--text-*`, `--font-weight-*`, and `--leading-*`
scales. Body text uses `--text-base` (14px); lists and forms use `--text-sm`
(13px) and `--text-xs` (12px); page titles use `--text-lg` (20px). The scale
also holds the sizes of the Paper detail frames: `--text-3xs` 10px,
`--text-2xs` 11px, `--text-lead` 15px, `--text-figure` 28px (a large figure,
with `--tracking-figure` and `--leading-figure`), and `--text-display` 36px
(a detail page title on Program and Session, with `--tracking-display` and
`--leading-display`). They are not applied to a page until its screen issue.
Use `Money` and `Time` for domain values.

## Layout

Use `PageHead`, `.stack`, and the existing `.grid-2` variants. `PageHead` has
a title, optional factual `meta`, facts beside the title (such as a status
pill), and `actions`; it has no instructional subtitle. Page actions go in the
top bar after Search, as in Paper: wrap them in `PageActions`
(`components/PageActions.tsx`; `PageHead actions` does this). Use compact 28px
buttons there. Phones have no room in the top bar, so the actions stay in the
page where `PageActions` sits. Use one primary action per decision group;
use secondary or ghost buttons for alternatives. Keep table reading order on
small screens, and preserve key facts in the existing phone summaries.

The shell uses a phone layout below 768px, a tablet rail through 1180px, and a
full desktop sidebar from 1181px. Data layouts can have their own breakpoints.
Use the existing `--space-*` scale. Note that `--space-7` is 32px and
`--space-8` is 40px; these names are not Tailwind spacing numbers.

## Elevation & Depth

Separate ordinary sections with surface color and thin borders. Use the existing
popover, dialog, and toast shadow tokens only for those floating surfaces.
Use `--duration-press` and `--duration-hover` for repeated control feedback.
`HoldButton` uses `--duration-hold` (600ms, `--ease-in`) and `--duration-drain` (200ms).
Special transitions retain their existing timing. Preserve reduced-motion rules.

## Shapes

Use the `--radius-*` tokens: `--radius-sm` 6px, `--radius-md` 8px,
`--radius-lg` 10px, `--radius-xl` 12px, as in Paper. Compact (28px) controls use
`--radius-compact`, which is 6px. Other controls use `--radius-md`; components
retain their existing radius classes. Small status pills can be fully rounded.
Controls use `--control-height` (44px), with the existing compact variant where
appropriate. Do not replace the radius scale with Tailwind's default values.

## Icons

Every icon comes from one set, drawn in the Paper file "Flowfokus Design" (page
"Icons"): a 16px grid, a 1.25 stroke, round ends, soft corners. Use
`<Icon name="members" />` from `components/ui/icon.tsx`. Its names are in
`ICON_NAMES`, and the gallery shows each one at `localhost:4001/components/icon`.
Icons draw in `currentColor`, so the text color sets the icon color. The status
icons (`paid`, `fulfilled`, `partlyFulfilled`, `partlyPaid`) also use
`currentColor` for their mark; a tone class on the parent gives the status
color, and a grey part uses `--color-ink-3`. An icon hides from assistive
technology unless it has an `aria-label`, so put a text label beside it.
There is no other icon library in the portal. The public site keeps its own.

Add a new icon to the Paper page first, then to `icon.tsx`. Where the set has
no icon for a job, use the closest one and say so here. These are the lucide
icons the portal used before, and what replaced them:

| Job | Icon |
| --- | --- |
| Alert, warning, info, notice (circle-alert, triangle-alert, info, bell) | `notifications` |
| Error, no, cancel, void, remove, delete, dismiss (x, circle-x, ban, trash, minus in Roles) | `close` |
| Clock, waiting, frozen (clock, snowflake) | `length` |
| Empty, off, unfulfilled (inbox, circle, package) | `unfulfilled` |
| Unpaid (circle-dashed) | `payments` |
| Part paid | `partlyPaid` |
| Archive price, hidden (archive, eye-off) | `visibility` |
| General access benefit, log in (dumbbell, log-in); Sign out (log-out, flipped) | `checkIns` |
| Refund, undo (undo-2); renew (refresh-cw); swap (arrow-right-left) | `arrowDown` / `sort` / `sort` |
| Notes, description (sticky-note, align-left) | `customItem` / `edit` |
| Forms | `customItem` |
| Metaobjects | `display` |
| Apps | `developer` |
| Automations | `activity` |
| Bookings table (table-2) | `capacity` |
| Programs (calendar-check, layers) | `programs` |
| Linked, unlinked, new member (user-check, user-x, user-plus) | `profile` |
| Keyboard shortcuts | `developer` |
| Light, dark, system theme (sun, moon, monitor) | `appearance` for all three |
| Mixed checkbox (minus) | a CSS bar; the set has no minus |

Two groups of marks are not from the set and stay as they were: the time and
credit rings (`components/parts/marks.tsx`) and the session status marks
(`features/schedule/marks.tsx`). Both are drawn state marks, not icons.



## Components

Import primitives from `src/components/ui/`. Domain wrappers and blocks live
in `src/components/ui.tsx` and named files under `src/components/`. See them
live, with code, at `localhost:4001/components` (local development only; see
[the gallery](../../docs/design-system.md#component-gallery)).

| Need | Existing API and default | State contract |
| --- | --- | --- |
| Action | `Button`: `variant="default"`, `size="default"` | CSS supplies hover, press, focus and disabled. Use `SubmitButton` for pending forms. |
| Alternative / destructive action | `secondary` (`outline` is an alias), `ghost`, `destructive` | Confirm consequential changes with `ConfirmDialog`; critical tone starts focus on Cancel. |
| Safe action that must not fire on a stray click | `HoldButton` (`components/ui/hold-button.tsx`): `variant="secondary"`, or `"default"` for a top-bar action | Hold 600ms to confirm. See [Hold to confirm](#hold-to-confirm). |
| Navigation styled as an action | Router `Link` with `buttonVariants()` | Keep link semantics; do not nest a button in a link. |
| Status | `Status state={…}` with visible label | Use the current response, not the requested outcome. `Pill` defaults to neutral for other labels. |
| Form field | `Field`, `describedBy`, `ui/input`, `ui/select` | Match input ID to field ID. Link hint/error IDs and set `aria-invalid`. |
| Price or amount | `MoneyInput` (`ui/money-input`), with `MoneyInputHint` or `MoneyInputAction` at the end | Every money field uses it. It shows the currency symbol ("RM"), and the symbol, amount, and hint share one baseline. Pass `invalid` instead of `aria-invalid`. Resize with `--money-input-height`. |
| Section | `Plate` (also exported as `Card`) | Title names the section. `flush` fits a table; `footer` holds totals or actions. |
| Feedback | `Notice` defaults to info; `FailureNotice` displays API failures | Use `live` for changed feedback, not every static notice. Error text gives a next step. |
| Collection state | `LoadingState`, `Empty`, `ErrorState` | Loading reserves space; empty describes no records; error describes a failed load. |

Good: sales rows use two `StatusMark`s from `saleMarks`
(`features/members/facts.ts`). Payment (Paid, Part paid, Unpaid, Void) and
fulfillment (Fulfilled, Unfulfilled, Access revoked) stay two separate marks.
Bad: setting `state="fulfilled"` because the user clicked Fulfill before the API
returns success. Payment and fulfillment are separate facts.

Good: `SubmitButton pending={action.pending} pendingLabel="Saving…"` keeps a
clear label and prevents repeat submission. Bad: a hand-styled `<div onClick>`
with no disabled, focus, or pending behavior.

Existing blocks to compose before adding another abstraction:

- `PageHead`: title, optional record metadata, title facts, and actions.
- `PageActions`: a page's actions, placed in the top bar from 768px.
- `Plate`: named section with body and optional action/footer.
- `StatusMark` with `saleMarks`: a sale's two facts, on the sales list, sale page, and member page.
- `ListToolbar` (`components/ListToolbar.tsx`): Paper "Table toolbar" on every
  list. Filter (`FilterMenu`) and the active chips (`FilterChips`, "Payment · is
  any of · Unpaid, Part paid" with a clear button) on the left, `SearchField`
  (28px, "/" hint) on the right. Phones put a full-width Filter, then search,
  then the chips on their own rows. `useSetListSearch` keeps filters and search
  in the URL. Each screen keeps its own filter groups and query params.
- `ListPager`: the range and page buttons under a redesigned list. It is also the
  footer of the new `ListTable`.
- `FormNotice`: a form's failed request in one bordered line (red icon, title,
  staff sentence). The fields keep their values.
- `ConfirmDialog`: one consequential decision with pending handling.
- `Field` plus `FailureNotice`: field errors and request failure at separate levels.

See the component source for exact props. Only document or use built variants.
A data block's parent owns loading, empty and failure branches; presentational
pieces do not each need their own request.

### Hold to confirm

`HoldButton` sits between a plain button and `ConfirmDialog`. The user presses
and holds for 600ms while a fill sweeps across the button. Space and Enter hold
the same way. Releasing early, or moving off the button, drains the fill in
200ms and shows the `holdLabel` hint ("Hold to confirm") for 1.5s. There is no
error color and no shake. A click from a screen reader or switch control
(`detail` 0, or no mouse, touch or pen) confirms at once, because those users
cannot hold. The action stays the accessible name; the hint is the description.
Reduced motion drops the scale and the sweep; the fill fades in instead.

`fill` picks how the hold shows progress, as in Paper "B · Variants":
`sweep` (default) fills the button; `dots` fills it with dither dots, for pages
that already use dotted bars; `ring` closes a ring around an icon, for row
actions with no room for a label (name it with `aria-label`); `line` runs a 2px
line under the label. `shortcut="c"` holds the button while C is held anywhere
on the page, under the single-key rules in `lib/shortcuts.ts`; pair it with
`line`. A tap of the key does nothing and shows the hint.

After the hold, the button shows `confirmedLabel` in the success color until
the Promise from `onConfirm` settles. `onConfirm` owns its failure path, such
as `FormNotice` or a toast.

Use it for safe actions that change state: mark attended, publish a
program, send an invoice. Keep `ConfirmDialog` for destructive, money-out, bulk
and input-taking actions. Before a screen swaps a dialog for a hold, it needs
an Undo, or its issue must say why it does not. Design: Paper page
"Experimental — Hold to confirm".

## Do's and Don'ts

- Make grouping and actions clear before adding words. Avoid card stacks around a single form.
- Keep real views in their domain folders and sample features in `features/preview`.

- Use semantic tokens in screens. Change raw swatches only in the palette.
- Reuse existing components before adding another variant.
- Keep status words tied to API facts. Paid does not mean fulfilled.
- Say Fulfill, not Deliver: Fulfill, Fulfill early, Fulfilled, Unfulfilled,
  and Fulfillment for the filter and column. The word matches Paper and the
  API domain term Fulfillment, so staff, designs, and code use one word.
- Keep focus visible, icon-only controls named, and fields labelled. Text
  fields show focus as a 1px ink border, as in Paper, with no ring. The search
  menu's field has no box at all. Buttons, menus, and other controls keep the
  `--color-focus` ring for keyboard focus.
- Preserve both themes and reduced motion when changing styles.
- Treat preview data as preview data. Do not imply it came from the API.

## Shell

The shell is `routes/$org/route.tsx`, with styles in `styles/shell.css` and
pages in `lib/pages.ts`.

- From 768px the app fills the viewport with no frame. The main column
  scrolls inside it; phones scroll the page.
- Sidebar: 232px in `--color-sidebar`, with the logo, the collapse button, the
  pages in groups, and the account control at the foot. Items are 30px; the
  selected item has `--color-selected`.
- Groups (`pageGroups`), in order: Calendar, Members, and Sales with no visible
  label; Catalog (Programs, Products); Customize (Forms, Metaobjects, Apps,
  Automations). A group with no readable page is left out. The rail shows a
  hairline between groups instead of the label. Apps and Automations need `settings:manage`. A role sees
  only the pages it can read, in the sidebar and in ⌘K. `/<org>` and the URLs
  of removed pages open the first page the role can read (`startPage`).
- The pages of the business's live [apps](../../docs/apps.md) sit above Customize, under
  Your apps, because staff open them every day. A page of an app is `features/apps/AppPage.tsx`: a title, its
  counts, and one table per block. Each row ends with the actions it offers now.
  A draft shows a Draft tag and Apply draft.
- A block can also be a screen that code describes (`features/apps/AppScreen.tsx`).
  Its tiles use the good, warning, and critical washes, always with text. A
  tile opens a menu with the actions of its entry, then Open. Tiles are 80 to
  160px wide, and a wide grid scrolls in its own box.
  A timeline is 80px an hour, with a column of at least 128px for each room or
  person. Items that overlap are side by side, and its hours stay in view when
  it scrolls sideways.
- An app opens at `/<org>/apps/<id>`, with its draft, what each object has,
  versions, and automation history. Each line of an object opens its part of the editor. Its editor is a page at `/<org>/apps/<id>/draft/edit`. Three parts
  keep that address clear of an app page, which has two.
- The app page lists what each action and screen reads and sets, and
  shows the source on demand.
- **Color.** A business can choose one of six (`--color-brand`). It fills the primary button, the
  organization tile, and the mark of the current page. It is never a status, and links, focus, and
  checked boxes stay blue. `data-accent` on the shell sets it (`tokens.css`).
- **Tabs on top** (`features/shape/TopNav.tsx`) replace the sidebar from 768px when the business
  chooses them: 56px, 36px tabs, a gap between groups. A phone keeps its tab bar.
- **Customize** (`features/shape/CustomizePanel.tsx`) turns the sidebar into its own editor. The
  icon of a page is its drag handle, its name is a field, and the ⋯ menu has every move for a
  keyboard. Sections of a record page get a dashed frame with Hide and two arrows. Changes save at
  once, with one Undo at the top and no toast.
- Account control: initials and name. Its menu holds Settings, Keyboard
  shortcuts, Theme, and Sign out.
- Top bar: 52px. Breadcrumb (organization, location, section, page), then
  Search with its ⌘K hint (its label shows from a 1000px page), the page's actions, and the page's ⋯ menu. The
  organization and location crumbs open their switchers and keep a small
  chevron. The location crumb shows on every page. A page with no extra
  actions has no ⋯.
- From 768px, the logo shares the top bar's centre line, and every page starts
  at the top bar's left edge. A page with a maximum width is not centred.
- Page actions are 28px compact buttons (`Button size="compact"`) with their
  key hint (`Kbd`, with `aria-keyshortcuts`). A key works only where its hint
  shows (`lib/shortcuts.ts`). Touch screens hide the hints and grow the
  buttons to 40px.
- Phones: the top bar holds the switchers and Search. The tab bar holds
  Calendar, Members, Sales, and More. Tablets and the collapsed sidebar use a
  56px rail.

## Shared parts

Redesigned screens use the parts in `components/parts/`, with rules in
`lib/list-parts.ts` and `lib/paging.ts` and styles in `styles/parts.css`. Each
part is in the gallery with its states.

| Part | Rule |
| --- | --- |
| `ListTable` | Table roles on a grid. 30px label row, then 56px two-line rows on list pages or 44px one-line rows on detail pages. A hairline divides the rows and gives way to the hover, focus, and selection fill. An empty table is one message on a `--color-well` box, with an action where there is one. The row box reaches 8px past the content edge so hover and focus never touch the content. A sortable header is a button with `aria-sort`. Loading is skeleton rows in the same columns. |
| Row selection | A checkbox column. Shift-click picks a range. Adjacent chosen rows merge into one band. `SelectionBar` floats at the bottom, announces the count, and clears on Escape. A row no bulk action covers is `unselectable`. |
| `ListGroup` | A collapsible 36px heading with a mark, a label, and a count, such as "Here 2". |
| `FilterBar` | Filter, a chip per filter, search with a "/" hint, and Display. A click on a chip's operator flips "is" and "is not". With no filter fields, the Filter button is left out. |
| `DisplayPopover` | Sort, column chips, and Reset to default. Focus stays inside; Escape returns it. |
| `DetailLayout` | A main column and a 304px right panel behind a hairline that runs to the foot of the page, as wide as a list page (`--page-max-width`). On a page under 880px the panel sits under the main column. |
| `ListHead` | A 24px title with the record count beside it, for list pages, Calendar, and app pages. |
| `DetailHero` | A 44px tile, the title, one muted line, and up to two stats. Programs and sessions use the 36px display title. |
| `ActivityFeed` | Event rows and comments in one feed. The API has no comments yet, so screens show events only. |
| `RecordBackdrop` | One faint pattern per record page, not on lists: dots (member), rings (sale), orbit dots (program), clock ticks (session), plus marks (product), small blocks (app, form, metaobject). Decoration only: `aria-hidden`, and hidden under `prefers-contrast: more`. |
| Marks | `StatusMark` and `TimeMark` show a state with its API word. `CreditRing`, `SpotColumn`, `MixBar`, and `AllowanceBar` draw amounts; always put the number beside them as text. |
| `TagChip` | A 20px pill with a dot. The dot never carries the meaning alone. |

The portal differs from Paper in the list head, the row hairlines, the section
titles, and the sidebar groups ([decision](https://github.com/kennedywee/flowfokus/issues/223)).
Other differences are for contrast: muted labels, the
pager range, and key hints use `--color-ink-3`, and the switch's off track uses
`--color-field-line` to reach 3:1.

## Screen conventions

- **List pages** (Members, Sales, Programs, Products): 36px sides, `ListHead`, then the filter bar, the list table,
  and `ListPager`. On a phone, Filter, search, and Display share one row, and every line of a
  row starts at the title, beside the tile. The New action and its N key sit in the top bar. Filters,
  search, and their "is not" flags live in the URL. Forms, Metaobjects, Apps, and Automations
  have a title and a table only (`features/build/ListFrame.tsx`), since a business has few. Archived
  apps come last.
- **Detail pages**: `DetailLayout` with the record's pattern and hero. Sections
  use `Section`: a 32px header with a 14px semibold ink title and View all, then flush rows.
  Primary actions go in the top bar or the section header they act on; rarer
  and destructive actions go in the ⋯ menu.
- **New and edit pages** are pages, not dialogs, on the record frame. They save
  with ⌘↵ and ask before discarding changes. After a create, the record opens
  with a toast. Forms, metaobjects, apps, and automations share `features/build/EditorPage.tsx`.
  Fields are at most 756px wide. The automation canvas fills the page (`wide`).
  A form has no other page, so its editor returns to the list.
- **Start page** (`features/shape/StartPage.tsx`): one question, the message box, and a card for each
  kind of business with the pages it brings. After a choice the sidebar forms in place, and the page
  becomes a short list of what is missing.
- **Assistant page** (`features/assistant/AssistantPage.tsx`): the first item of the sidebar. A new
  chat is one centered column, 720px at most: the mark, a question, a large composer, suggestions
  that fill the composer, and the person's chats. A chat fills the height and scrolls inside. When
  it opens another page, the chat goes on in the panel there.
- **Assistant panel** (`features/assistant/AssistantPanel.tsx`): a panel at the right of every other
  page, from the round button at the bottom right or ⌘I. The button is hidden while the panel is
  open. Toasts, the tab bar, a fixed Save bar, and the end of the page stay clear of it.
  The panel has its own column, 300px to 360px wide, and the page gets narrower beside it. A window
  under 900px has no room for that: there it is a sheet over the page, full screen on a phone, and
  it closes when the assistant opens a page. It stays open between pages and after a reload.
- **Chats.** A draft opens in the usual New page, filled in and not saved. An app draft opens as its
  preview, with Apply draft. A step of the assistant is a small line with a spinner, then a check,
  and the same step in a row shows once. A change to records is a card (`ChangeCard.tsx`) with its
  facts, the old value struck through, Confirm, and Dismiss. Confirm is red when the change ends
  something.
- **Page width.** The sidebar and the assistant both take room from the page. So page layouts use
  container queries (`@container page`, or a container on the section), not the window's width.
- **Custom fields** that a business adds to members, programs, and sales show as the last group of the
  right panel, with Edit (`features/objects/RecordFields.tsx`). Without fields, the group is not
  there. Metaobjects lists the three records under Built-in for people who can change them.
- **App sections** follow the built-in sections in the main column (`features/apps/RecordPanels.tsx`).
  Fields and app sections are ordered with a Move up button on each row (`features/forms/MoveUp.tsx`).
- **Settings** is a dialog at `?settings=<page>` on any organization address. A
  switch or select saves when changed, with a toast; a refusal restores the old
  value. Text fields save with one Save button.
- **Missing data**: screens show only API data. Leave out what the API cannot
  supply, and track it in an issue. Do not fill the gap with sample data.
- **Sign-in screens**: one card with the mark, a title, one message, one
  button, and the account line. There is no password form in the portal.
