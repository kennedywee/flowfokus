# Views

A view is an interactive screen of an [app](apps.md), such as a front desk, a tee sheet, or a board. It is one React component. The assistant writes it, or a developer does. It runs in the portal page, not in a frame.

**Custom views are off in production.** They run beside the session of the staff member, so they need a frame of their own first. `CUSTOM_VIEWS=true` turns them on, as on staging. They are always on for local work. The views of our own blueprints work everywhere, as long as their source is unchanged.

## In the manifest

```json
{
  "pages": [{ "slug": "wall", "title": "Locker wall", "blocks": [
    { "kind": "view", "title": "Locker wall", "object_type": "locker", "view": "locker_wall", "reads": [] }
  ] }],
  "views": [{ "id": "locker_wall", "source": "import { Stack } from \"flowfokus\" ..." }]
}
```

An app has at most 10 views, and a source is at most 32 KB of TSX. `filter` and `reads` work as in a [screen](app-code.md#screens).

## The component

It gets `{ entries, records, today, now, app }`. Someone who may not see a kind of record gets an empty list. `app` changes things:

| Call | What it does |
| --- | --- |
| `run(entry, action, answers)` | Runs an action of the entry |
| `add(source, values)` | Adds an entry |
| `change(entry, values)` | Changes fields of an entry |
| `open(entry)` | Opens the record or the entry |
| `checkIn(booking)` | Marks a booked member as here |
| `goTo(page)` | Opens a page of the portal |

- Each call answers `true` when it worked. The portal shows the message and loads the records again.
- A call works only within 5 seconds of a click, a key, or a drop. A view cannot change something by itself.
- When an answer is missing, or an action makes a sale, the portal opens its own dialog.
- The backend checks the permission and the rules of each change, as for every other screen.
- A draft shows the view, but `app` changes nothing.

It imports only from `flowfokus`: the kit, the icons, and the hooks `useState`, `useReducer`, `useMemo`, and `useCallback`. Plain elements work too, with `className` and `style`. `<Style css>` adds CSS that reaches only this view.

`packages/api/src/view-kit.ts` lists the kit and its props. The backend checks a view against it, and the portal draws from it. The guide for the assistant is `view-guide.ts`, and the tools are `read_view_guide`, `read_view`, and `try_view`.

## How it runs

```mermaid
flowchart LR
  S[TSX in the manifest] --> C[Backend compiles it]
  C --> D[Draws it once in the code sandbox]
  D -->|fails| R[Refused, with the reason]
  D -->|works| M[Saved]
  M --> P[Portal imports it as a module from its own address]
  P --> V[Component with the portal's kit]
```

- The portal serves the module at `/<business>/view-code/<app>/<view>`, for signed-in staff who may see the app. The content security policy stays the same.
- The compiler hides names such as `window`, `document`, and `fetch`. Some tags and props are refused, such as `iframe` and `dangerouslySetInnerHTML`. This keeps a view on the kit. **It is not protection against hostile code.**
- When a view fails, staff see the reason and a plain table of the entries.
- When the assistant adds a view or changes its source in the [shape](shape.md), a person confirms it before it is live.

## Our own views

The blueprints ship with views in `apps/backend/src/organization/domain/apps/blueprints/views/`. A business keeps the source it started with. When you change a view there, a business that has the old source counts as custom, so in production it falls back to the table until it takes the new one.

| Part | Place |
| --- | --- |
| Compile, check, draw | `apps/backend/src/organization/domain/apps/view-*.ts`, `views.ts` |
| Kit, drag, `app` | `apps/portal/src/features/views/` |
| Module address | `apps/portal/src/routes/$org/view-code/` |
