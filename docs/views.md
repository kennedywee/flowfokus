# Views

A view is an interactive screen of an [app](apps.md), such as a front desk, a tee sheet, or a board. It is one React component. The assistant writes it, or a developer does.

Its code runs in a worker, inside a frame without an origin. The app that shows it draws what the code describes. So any design is possible, and the code still cannot reach the session or the network.

`CUSTOM_VIEWS=false` on the backend switches every custom view off at once. Staff then see a plain table. The views of our own blueprints stay on, as long as their source is unchanged.

## In the manifest

```json
{
  "pages": [{ "slug": "wall", "title": "Locker wall", "blocks": [
    { "kind": "view", "title": "Locker wall", "object_type": "locker", "view": "locker_wall", "reads": [] }
  ] }],
  "views": [{ "id": "locker_wall", "source": "import { Stack } from \"flowfokus\" ..." }]
}
```

An app has at most 10 views, and a source is at most 32 KB of TSX. `filter` and `reads` work as in a [screen](app-code.md#screens). Someone who may not read one of its records does not see the view.

## On the page of a record

A section on the page of a member, a program, or a sale can show a view too. Give the panel a `view`, and `reads` when it needs more:

```json
{ "member_panels": [{ "title": "Visits", "object_type": "$bookings", "reference_field": "member", "columns": ["date", "status"], "view": "visits" }] }
```

- `entries` are the ones that point at the record. The component also gets `record`, with the values of that member, program, or sale.
- On the page of a member, `$bookings` and `$sales` are those of that member, past ones too.
- `app.add("entries")` points the new entry at the record.
- `columns` are for the table that shows when the view fails.

## On the public site

A [public page](public-pages.md) can show a view. Give the page a `view`. It replaces the tables of the page.

```json
{ "site_pages": [{ "slug": "lockers", "title": "Lockers", "object_type": "locker", "columns": ["number", "status"], "view": "locker_map" }] }
```

- The component gets `{ entries, own, signedIn, canRequest, today, now, app }`. `entries` hold only the public columns, without real ids. `own` are the entries of the signed-in member.
- `app` has `run` for the member's own entries, `request` for the request of the page, and `goTo` for a page of the site. The server checks each one as it does for the plain page.
- Everyone can read the code of the view, at `GET /public/pages/{app}/{page}/view`. The code must hold no secrets.
- The site has its own kit in its own style. When the view fails, the tables of the page show.

## The component

It gets `{ entries, records, today, now, app }`. `app` changes things:

| Call | What it does |
| --- | --- |
| `run(entry, action, answers)` | Runs an action of the entry |
| `add(source, values)` | Adds an entry |
| `change(entry, values)` | Changes fields of an entry |
| `together([...])` | Makes up to 50 changes, all or none. An action with a sale or with code cannot be in it |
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
  M --> W[Worker in the frame runs it]
  W -->|description| P[Portal draws it with its kit]
  P -->|click, typing, drop| W
```

- The frame is `/view-frame`. Its policy allows no network, no storage, and no other script. It has no origin, so it has no session. The portal's own policy keeps the frame on this address.
- The worker keeps the state of the components. It sends a description of the whole screen after each change, and React in the portal updates only what differs.
- The portal reads each tag and prop of the description against a list. It leaves out everything else, such as `iframe`, `href`, and `img`. CSS cannot load a file or reach outside the view.
- The portal moves a dragged card and shows typed text by itself, so neither waits for the worker.
- A view that does not answer within 5 seconds is ended. It cannot stop the portal.
- When a view fails, staff see the reason and a plain table of the entries.
- When the assistant adds a view or changes its source in the [shape](shape.md), a person confirms it before it is live.

## Our own views

The blueprints ship with views in `apps/backend/src/organization/domain/apps/blueprints/views/`. A business keeps the source it started with. When you change a view there, a business that has the old source counts as custom, so it falls back to the table where custom views are switched off.

| Part | Place |
| --- | --- |
| Compile, check, draw | `apps/backend/src/organization/domain/apps/view-*.ts`, `views.ts` |
| Frame, worker, drawing rules | `packages/api/src/view-frame.ts`, `view-runtime.ts`, `view-session.ts`, `view-tree.ts` |
| Parts and CSS that both apps use | `packages/api/src/view-parts.tsx`, `views.css` |
| Kit, drag, `app` of the portal | `apps/portal/src/features/views/` |
| Kit and `app` of the public site | `apps/site/src/views/` |
