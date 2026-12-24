# Shape

The shape is what makes Flowfokus the software of one business: its pages, their names and order, its own fields and lists, its checks, and its look. A new business starts without one.

Most changes to it are live at once, with undo ([decision](https://github.com/kennedywee/flowfokus/issues/251)).

## What it is

The shape is one [app](apps.md) with `purpose: business`. A business has at most one. It is not in the list of apps, and it cannot be archived.

| Part of the manifest | What staff see |
| --- | --- |
| `sidebar` | The pages, their names, order, and groups. The first page is the start page. |
| `look` | The color (`accent`), and pages at the side or in tabs on top (`navigation`) |
| `objects`, `pages` | Lists of the business, such as lockers |
| `record_fields`, `record_pages` | Fields on members, programs, and sales, and the order of the sections on their pages |
| `decisions`, `code`, `site_pages`, panels | As in every app |

- A live app that already had a sidebar becomes the shape at the first change.
- The look only offers our own colors and layouts. A business cannot bring its own frontend code.
- Money, bookings, and access stay in the core.

## Changing it

```mermaid
flowchart LR
  person["Customize"] --> change["PATCH /staff/shape"]
  assistant["Assistant"] --> risk{"Is undo enough?"}
  risk -- "yes" --> change
  risk -- "no" --> confirm["A person confirms"] --> change
  change --> live["New live version"]
  live -- "undo" --> before["The version before"]
```

- `PATCH /staff/shape` takes only the parts that change. An object, a page, or a field takes the place of the one with the same key. A list that names every item it had also sets their order. Code that nothing uses anymore goes away.
- Every change is checked as a whole, becomes a version, and is live at once. Undo restores the version before, one step at a time.
- No change deletes an entry. A list or a field that leaves comes back with its values.
- Every write sends the `revision` it read. An older one gets `version_conflict`.
- `listRisks` in `shape-changes.ts` names what undo cannot take back: a check that can refuse a booking or a sale, that ends, or whose fields change, an action that records a sale or runs code, and an automation. From the assistant, these wait for a person. The first shape of an `empty` business does not wait: there is nothing to refuse yet, and the card lists these parts.

## Onboarding

`StaffOrganization.shape` tells people with `settings:manage` where the business is.

1. `empty` is true for a business with no shape, no live app, and no program, product, or member. `/<org>` then opens `/<org>/start`, and the sidebar has no pages.
2. The page asks what the person runs. They describe it to the assistant, or choose a [blueprint](apps.md#where-it-lives) with a sidebar. "Something else" starts from the usual pages.
3. The page then lists what is still `missing`: a location, programs, products, and members, by the names of that business. Set up stays in the sidebar until nothing is missing.

A person can choose again later. That replaces the whole shape, and undo brings the old one back.

## Customize

Customize is at the foot of the sidebar, for `settings:manage`. The sidebar becomes its own editor: staff drag, rename, hide, and add pages there. On the page of a record, each section can move or hide, and the custom fields can change. On a phone or a narrow window the editor is a sheet.

## Where it lives

| Part | Place |
| --- | --- |
| Rules | `shape.ts`, `shape-changes.ts`, and `shape-tools.ts` in `apps/backend/src/organization/domain/apps/` |
| Screens | `apps/portal/src/features/shape/` |
