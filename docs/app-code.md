# Code in apps

Code in an [app](apps.md) does three things. It works out what an action sets, such as which price to use. It describes [screens](#screens), such as a floor plan. For a screen that people work in, write a [view](views.md). It [decides](#decisions) if a member may book or buy. The assistant or a developer writes the code, and a person applies it.

## How an action runs

```mermaid
sequenceDiagram
  participant S as Staff
  participant G as Business's Durable Object
  participant C as Sandbox
  S->>G: Rent A1
  G->>G: Check the permission, the condition, and the answers
  G->>C: The entry, the answers, and the facts the action may read
  C-->>G: Values to set, or a reason to refuse
  G->>G: Check again, check the rules, and save
  G-->>S: A1 is rented
```

**The code decides. Flowfokus checks and saves.** The code never writes to the database.

## Write an action

The manifest holds one ES module in `code`. Its default export has one function for each action that has `code`, named after the action's `id`.

```js
export default {
  rent({ entry, answers, today, prices }) {
    if (answers.rented_until <= today) return { refuse: "Choose a day after today." };
    const locker = prices.find(({ product }) => product === (entry.size === "Large" ? "Large locker" : "Locker"));
    return locker ? { set: { price: locker.id } } : { refuse: "Add a price for this locker first." };
  },
};
```

| The function gets | What it is |
| --- | --- |
| `entry` | The values of the entry, by field ID |
| `answers` | What the person filled in |
| `today` | The date in the business's time zone |
| `prices` | The prices the business offers now: `id`, `product`, `variant`, `label`, `amount_minor`, `currency`, `duration_days`. Only when `reads` lists `prices`. |
| `members` | The members that the entry points at, by field ID: `members.player.values.handicap`. Only when `reads` lists `members`. |

It returns `{ set: { field_id: value } }` or `{ refuse: "reason" }`. A field it leaves out stays the same. `null` empties a field. Staff see the reason of a refusal.

The action says what the code may do: `code: { reads: ["prices"], sets: ["price"] }`. A field in `sets` cannot also be in the `asks` or `sets` of the action.

## Decisions

A decision is a rule of the business: `{ id: "may_play", label: "Playing rights", asked: "booking", reads: [] }`. Flowfokus asks it before each `booking` or `sale`, by staff, by a member on the public site, or by an action.

```js
export default {
  may_play({ member, program, session }) {
    const weekend = session.weekday === 0 || session.weekday === 6;
    if (member.values.playing_rights === "Weekday" && weekend) return { refuse: "A weekday membership does not include weekends." };
    return { allow: true };
  },
};
```

- It gets `member`, `today`, and `records`. A booking adds `program` and `session`. A sale adds `price`. A session has `id`, `program`, `date`, `time`, and `weekday`, where 0 is Sunday.
- `records` holds what `reads` asks for, without the records of other members.
- The person who books or buys reads the reason. A decision can only refuse. It cannot allow what the core refuses.
- A sale of a ticket is asked for the sale, and for the booking of each member. Guests are not asked.
- When the code fails, nothing is booked or sold (`code_failed`). There is no override for staff. Change or archive the app.
- A request that succeeded before is not asked again. If a fact changes while the code runs, the answer is `version_conflict`.

## Screens

A page can have a `screen` block: `{ kind: "screen", title, object_type, filter, draw: "floor" }`. `draw` names a function in the same module. The function returns a description, and the portal draws it with its own components. **The code never runs in the browser, and it cannot send HTML.**

```js
export default {
  floor({ entries, today }) {
    const items = entries.map(({ id, name, values, names }) => ({
      title: name,
      text: names.member ?? values.status ?? "No status",
      tone: values.status === "Free" ? "good" : "warning",
      entry: id,
    }));
    return [{ kind: "grid", columns: 6, items: [...items.slice(0, 2), null, ...items.slice(2)] }];
  },
};
```

An entry has `id`, `name`, `values`, the `names` of linked records (each name is cut at 100 characters), and the IDs of the `actions` it offers now.

| Node | What it holds |
| --- | --- |
| `text` | `text`, `tone` |
| `stats` | Up to 8 `items` of `{ label, value }` |
| `grid` | 1 to 12 `columns` and `items` of tiles. `null` is a gap, such as an aisle. |
| `list` | `items` of tiles |
| `bars` | Up to 40 `items` of `{ label, value, text }` |
| `timeline` | A day: `from`, `to`, and up to 50 `columns` of `{ title, items }`, such as rooms. An item is a tile with a `start` and an `end`. |
| `group` | A `title` and `items` of the nodes above |

- A tile is `{ title, text, tone, entry }`. A tile with an `entry` opens a menu with the actions of that entry. The actions keep their own rules and permissions.
- Times are `HH:MM`, and an end can be `24:00`. A session that ends after midnight has an `ends` before its `time`, so end its item at `24:00`.
- Items that overlap in a column of a timeline are side by side. It grows to show an item outside `from` and `to`.
- For a board, draw a `grid` with a column for each status. For a form with steps, use one action for each step, and a choice field that says which step is next.
- A tone is `neutral`, `good`, `warning`, or `critical`. A tile with a tone needs a `text`, so the color never stands alone.
- A block can read more: `reads: [{ as: "bookings", object_type: "$bookings" }]` gives the code `records.bookings`.
- The code gets only the entries that its block reads, and only the names that the viewer may read. People with different permissions never share a sandbox.
- When the code fails, staff see a plain list of the entries. People who manage apps also see the reason.
- A screen has at most 50 nodes and 600 tiles. Nodes inside a group and gaps in a grid count too.

## What it cannot do

- It has no network, no storage, and no secrets. It cannot reach another business.
- It gets 50 ms of CPU time and 3 seconds in total. Its answer can be 256 KB. The code can be 32 KB.
- It can only set the fields the action lists. A price must be one that the business offers now, so it cannot make up an amount.
- An action or a screen gets only what that person may read. A decision reads for the business, and only its reason comes back.
- An automation cannot run it.
- When it fails, takes too long, or refuses, nothing changes. When the entry changed while it ran, the person gets `version_conflict`.
- Do not keep values between runs. The same sandbox can serve another person of the business. Actions that read different facts never share one. A test run never shares one with a real run.

## Before it goes live

- Saving a draft loads the code and checks that each action, screen, and decision has its function. It draws each screen once without entries. Code that does not work is refused.
- The page of the app shows in words what each action reads and sets, and what each screen reads, for people who do not read code. The backend enforces the same lists.
- An agent can run an action on made-up values with the `try_action` tool, draw a screen with `try_screen`, and ask a decision with `try_decision`. Nothing is saved.

## Where it runs

The sandbox is a Cloudflare [Dynamic Worker](https://developers.cloudflare.com/dynamic-workers/), through the `APP_CODE` binding. It needs the Workers Paid plan. Where the binding is missing, saving or running code answers `code_unavailable`, and the rest of the app works.

`apps/backend/scripts/sandbox.mjs` runs hostile code in the real runtime. **The local runtime does not enforce the CPU or memory limit.** An endless loop stops the local backend until you restart it. Cloudflare's servers do stop it.

| Part | Place |
| --- | --- |
| Sandbox | `apps/backend/src/sandbox/` |
| Rules | `apps/backend/src/organization/domain/objects/decide.ts`, `domain/apps/code.ts`, `domain/apps/screens.ts`, `domain/decisions/` |
| Screens | `apps/portal/src/features/apps/CodeEditor.tsx`, `AppCode.tsx`, `AppScreen.tsx` |
