# Apps

An app adds something to Flowfokus, such as locker rentals. One app can also be the whole business, such as a golf club, a fighting gym, or a spa. That one is the [shape](shape.md) of the business, and its changes are live at once. An app is data. It can also hold [code](app-code.md) for actions, screens, and decisions.

## What an app is

An app is one manifest: a JSON document with these parts. The full shape is `AppManifest` in the [API contract](../packages/api/openapi.yaml).

| Part | What it holds |
| --- | --- |
| Objects | The app's own [metaobjects](domain.md#metaobjects): their fields, [rules, actions](#rules-and-actions), and [automations](#automations) |
| Pages | Counts, tables, [screens](app-code.md#screens), and interactive [views](views.md) of those objects or of the [built-in records](#built-in-records). Staff open them from the sidebar. |
| Sections | The entries that point at a member, a program, or a sale, shown on the page of that record as a table or a [view](views.md#on-the-page-of-a-record). The manifest calls them `member_panels`, `program_panels`, and `sale_panels`. |
| Public pages | [Pages on the public site](public-pages.md), for visitors and for signed-in members. The manifest calls them `site_pages`. |
| Record fields | Fields on every member, program, or sale, such as a belt or a handicap |
| Decisions | Code that Flowfokus [asks before it books or sells](app-code.md#decisions) |
| Sidebar | The pages that staff see, their order, names, and groups. The first page is the start page. |
| Record pages | [The order of the sections](#record-pages) on the page of a member, a program, or a sale. The manifest calls it `record_pages`. |
| Look | The color, and where the pages are. Only with a sidebar. |

- An app never shows the objects of another app. Its fields can point at members, programs, prices, and sales.
- Money and capacity stay in the core tables. An app can refuse a booking or a sale, and an action can ask for a new sale. The core makes the sale. An app cannot change a price, a payment, a booking, or access.
- A record field belongs to its app. The Forms page and other apps cannot change its settings.
- Only one live app can have a sidebar. A page that it leaves out keeps its address and stays in the search.
- An app has no network access. Its only code runs in a [sandbox](app-code.md).

## Record pages

The app that has the sidebar can also move or hide the sections on the page of a member, a program, or a sale. `RECORD_PAGES` in `packages/api/src/record-pages.ts` lists them.

- What someone paid, received, or may enter can move, but never be hidden. A section that is the only place for its work also always shows, such as the forms of a member or the sessions of a program.
- A section that the layout does not name follows after the others, so a new section of Flowfokus is never lost.
- The name of the record, its actions, and the side panel stay in place.

## Built-in records

A page or a decision can read `$members`, `$programs`, `$sessions`, `$bookings`, and `$sales`. `RECORD_KINDS` in `packages/api/src/records.ts` lists their fields and the permission that each one needs.

- They are read-only. A table row opens the record itself.
- A block that the viewer may not read is left out. A page with no block left is not in the sidebar.
- A block gets at most 500 records and says how many it left out. The other records that a screen reads keep the linked ones first. Sessions and bookings start from today.

## Rules and actions

An object can hold two kinds of logic. Both are part of the manifest.

| Logic | What it says | Example |
| --- | --- | --- |
| Rule | `unique`: no two entries have the same value | Two lockers cannot have the number A1 |
| Rule | `needed_when`: a field cannot be empty when another field has a value | A rented locker needs a member |
| Action | When it is offered, what it asks for, and what it sets | Rent asks for a member and a date, and sets the status |

- The rules are checked on every save, also when an action saves. Entries that existed before a rule stay as they are until their next save.
- An action checks its condition, checks the rules, and saves in one transaction. When two staff rent the same locker, the second one gets `action_unavailable`.
- An action can set a choice, a checkbox, or the date of today in the business's time zone. It can empty a field that is not required. It cannot untick a required checkbox.
- An action changes one entry. It cannot change another entry, an existing sale, or a booking.
- With `updates`, an action also copies a field of the entry into a field of the app on the linked member, program, or sale. Passing a grading sets the belt.
- With `sale`, an action also records a desk sale of the price on the entry, and links it. The person needs `purchases:create`. The sale and the entry save together, or not at all. A later void or refund does not change the entry.

## Automations

An automation runs an action of the app without a person, or adds an entry. It is part of the manifest. A business can also build [automations without an app](automations.md).

| Start | When it runs |
| --- | --- |
| `date` | Up to 365 days before or after a date field, at the start of that day in the business's time zone |
| `added` | A person adds an entry, in the same save |
| `changed` | A person changes the values of an entry, in the same save |
| `booking.confirmed` | A member has a confirmed booking. It can count only the first booking of a member, or only some programs. |
| `booking.cancelled` | The confirmed booking of a member is cancelled. A cancelled session starts it once for each booking. |
| `sale.paid` | A sale is paid in full. It can count only some products. A void or a refund starts nothing. |

- It only runs on an entry that offers the action, and it keeps to the rules. It cannot run an action that asks for an answer or runs code.
- A `date` automation runs once for each entry and date. A date that has passed when the automation goes live counts too.
- A change by an automation does not start another automation, so they cannot loop.
- `booking.confirmed`, `booking.cancelled`, and `sale.paid` run in the same save as the booking or the payment, and never change it. When one fails, the booking or the payment stays. A held spot and a guest without a member start nothing.
- Only these three can add an entry. The manifest names a fixed value or a fact, such as the member, for each field. A draft that leaves a required field empty is refused.
- To run an action, these three need `match`: a field that points at the same member, program, or sale. They skip an entry that was added for another booking, and change at most 50 entries at once.
- When a run fails, the entry stays as it is, and the save of the person is kept. A failed `date` run is tried again after the entry or the app changes.
- Staff who manage the app see the latest 50 runs, with the reason of each failure. Runs without a date are kept for 90 days.
- Archiving the app stops its automations. They also wait while the business is deleted.

## From draft to live

Every app except the [shape](shape.md) goes live this way.

```mermaid
flowchart LR
  start["Blueprint, blank app, or agent"] --> draft["Draft"]
  draft --> check{"Would it work?"}
  check -- "no" --> draft
  check -- "yes" --> preview["Preview"]
  preview -- "a person applies it" --> live["Live version"]
  live -- "edit" --> draft
  live -- "restore an earlier version" --> live
```

- Every save checks the whole manifest. A manifest that would not work is refused, with the path of each problem.
- Staff keep the live version until someone applies the draft. An app has at most one draft and one live version.
- Applying a draft changes the objects, the pages, and the panels in one transaction.
- Restoring a version copies its manifest into a new version. History never changes.
- No step deletes an entry. An object or a field that leaves the app is hidden, and returns with its values.
- A field ID keeps its kind and its target forever, also after the field was removed.
- Every write sends the `revision` it read. An older one gets `version_conflict`.

An object that belongs to an app changes only through the app. `/staff/objects` does not list it. Its entries use the same entry routes as every metaobject.

Staff build apps on the Apps page of the sidebar. The list, an app, and its editor each have an address under `/<org>/apps`. The [Automations page](automations.md) also lists the automations of every open app. Each one opens in the editor of its app.

## Who can do what

| Action | Needs |
| --- | --- |
| Open a page or a section | `members:read`. A section on a program or a sale also needs `programs:read` or `purchases:read`. |
| Add, change, or archive an entry, or run an action on it | `members:create` |
| See the name of a program, a price, or a sale that an entry points at | `programs:read`, `products:read`, or `purchases:read` |
| See what the automations did | `settings:manage` and `members:read` |
| Run an action that makes a sale | `members:create` and `purchases:create` |
| Draft, preview, apply, restore, or archive an app | `settings:manage`. A preview shows entries only with `members:read`. |

## Limits

A business has at most 10 apps and 50 objects. An app has at most 10 objects, 10 pages, 5 public pages, and 5 sections for each built-in page. A page has at most 12 blocks. An object has at most 20 fields, 10 rules, 10 actions, 10 automations, and 500 entries. An app adds at most 10 fields to each kind of record, and 10 decisions.

## Agents

The assistant drafts apps in a chat, beside a preview of the draft. See [Assistant](assistant.md). `domain/apps/tools.ts` holds its tools. Each has a name, a description, and a JSON Schema for its input.

- An agent acts for a signed-in member of staff and has the permissions of that person.
- An agent can read the objects, read the apps, check a manifest, try the code of an action, a screen, or a decision, and save a draft with these tools. They never return entries, staff names, or real prices.
- An agent can change the [shape](shape.md#changing-it) by itself when undo can take the change back. It never applies, restores, or archives another app, or runs an action, by itself. In the chat, the assistant [proposes the change](assistant.md#records-and-changes), and a person confirms it.

## Where it lives

| Part | Place |
| --- | --- |
| Rules | `apps/backend/src/organization/domain/apps/` |
| Tables | `apps`, `app_versions`, `automations`, `automation_versions`, `automation_runs`, and `metaobject_definitions.app_id` |
| Blueprints | `domain/apps/blueprints/`: gym, fighting gym, golf club, Pilates studio, spa, locker rentals, and equipment care |
| Built-in records | `domain/records/` |
| Screens | `apps/portal/src/features/apps/`, and `apps/site/src/routes/pages/` for the public site |
