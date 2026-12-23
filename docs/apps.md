# Apps

A business builds its own apps on Flowfokus, such as locker rentals. An app is data. An action can also run [code](app-code.md), and code can describe a screen. It is behind the `apps` feature.

## What an app is

An app is one manifest: a JSON document with these parts. The full shape is `AppManifest` in the [API contract](../packages/api/openapi.yaml).

| Part | What it holds |
| --- | --- |
| Objects | The app's own [metaobjects](domain.md#metaobjects): their fields, [rules, actions](#rules-and-actions), and [automations](#automations) |
| Pages | Counts, tables, and [screens](app-code.md#screens) of those objects. Staff open them from the sidebar. |
| Sections | The entries that point at a member, a program, or a sale, shown on the page of that record. The manifest calls them `member_panels`, `program_panels`, and `sale_panels`. |
| Public pages | The entries that anyone can see on the [public site](#public-pages). The manifest calls them `site_pages`. |

- An app shows only its own objects. Its fields can point at members, programs, prices, and sales.
- Money and capacity stay in the core tables. An app cannot change a sale, a booking, or access.
- An app has no network access. Its only code runs in a [sandbox](app-code.md).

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
- An action changes one entry. It cannot change another entry, a sale, or a booking.

## Public pages

An app is private until a business adds a public page to it and applies the draft. The page is at `/pages/<app>/<page>` on the public site, with a link in the menu.

| Who | What they see |
| --- | --- |
| Visitor | The fields that the business chose, for the entries that fit the filter |
| Signed-in member | Also the entries that point at them, with their own choice of fields. The filter does not apply. |

- A field that points at a member, a price, or a sale cannot be a column. The API refuses it.
- The name of a program shows only while the program is published.
- Nobody can run an action or change an entry there. Screens stay in the portal.

## Automations

An automation runs an action of the app without a person. It is part of the manifest.

| Start | When it runs |
| --- | --- |
| `date` | Up to 365 days before or after a date field, at the start of that day in the business's time zone |
| `added` | A person adds an entry, in the same save |
| `changed` | A person changes the values of an entry, in the same save |

- It only runs on an entry that offers the action, and it keeps to the rules. It cannot run an action that asks for an answer or runs code.
- A `date` automation runs once for each entry and date. A date that has passed when the automation goes live counts too.
- A change by an automation does not start an `added` or `changed` automation, so they cannot loop.
- When a run fails, the entry stays as it is, and the save of the person is kept. A failed `date` run is tried again after the entry or the app changes.
- Staff who manage the app see the latest 50 runs, with the reason of each failure. Runs of `added` and `changed` are kept for 90 days.
- Archiving the app stops its automations. They also wait while the `apps` feature is off or the business is deleted.

## From draft to live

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

Staff build apps on the Apps page of the sidebar. The list, an app, and its editor each have an address under `/<org>/apps`. The Automations page lists the automations of every open app, with one history. Each one opens in the editor of its app.

## Who can do what

| Action | Needs |
| --- | --- |
| Open a page or a section | `members:read`. A section on a program or a sale also needs `programs:read` or `purchases:read`. |
| Add, change, or archive an entry, or run an action on it | `members:create` |
| See the name of a program, a price, or a sale that an entry points at | `programs:read`, `products:read`, or `purchases:read` |
| See what the automations did | `settings:manage` and `members:read` |
| Draft, preview, apply, restore, or archive an app | `settings:manage`. A preview shows entries only with `members:read`. |

## Limits

A business has at most 10 apps and 50 objects. An app has at most 10 objects, 5 pages, 5 public pages, and 5 sections for each built-in page. A page has at most 12 blocks. An object has at most 20 fields, 10 rules, 10 actions, 10 automations, and 500 entries.

## Agents

The assistant drafts apps in a chat, beside a preview of the draft. See [Assistant](assistant.md). `domain/apps/tools.ts` holds its tools. Each has a name, a description, and a JSON Schema for its input.

- An agent acts for a signed-in member of staff and has the permissions of that person.
- An agent can read the objects, read the apps, check a manifest, try the code of an action or a screen, and save a draft. It never receives entries, staff names, or real prices.
- An agent cannot apply, restore, or archive. There is no tool for it, and the rules refuse it. It has no tool to run an action yet.

## Where it lives

| Part | Place |
| --- | --- |
| Rules | `apps/backend/src/organization/domain/apps/` |
| Tables | `apps`, `app_versions`, `automation_runs`, and `object_definitions.app_id` |
| Blueprints | `domain/apps/blueprints.ts` |
| Screens | `apps/portal/src/features/apps/`, and `apps/site/src/routes/pages/` for the public site |
