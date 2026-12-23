# Code in apps

An action of an [app](apps.md) can run code to decide what the manifest cannot say, such as which price to use. It is behind the `app_code` feature. The assistant or a developer writes the code, and a person applies it.

## How it runs

```mermaid
sequenceDiagram
  participant S as Staff
  participant G as Gym's Durable Object
  participant C as Sandbox
  S->>G: Rent A1
  G->>G: Check the permission, the condition, and the answers
  G->>C: The entry, the answers, and the facts the action may read
  C-->>G: Values to set, or a reason to refuse
  G->>G: Check again, check the rules, and save
  G-->>S: A1 is rented
```

**The code decides. Flowfokus checks and saves.** The code never writes to the database.

## Write it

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
| `today` | The date in the gym's time zone |
| `prices` | The prices the gym offers now: `id`, `product`, `variant`, `label`, `amount_minor`, `currency`, `duration_days`. Only when `reads` lists `prices`. |

It returns `{ set: { field_id: value } }` or `{ refuse: "reason" }`. A field it leaves out stays the same. `null` empties a field. Staff see the reason of a refusal.

The action says what the code may do: `code: { reads: ["prices"], sets: ["price"] }`. A field in `sets` cannot also be in the `asks` or `sets` of the action.

## What it cannot do

- It has no network, no storage, and no secrets. It cannot reach another gym.
- It gets 50 ms of CPU time and 3 seconds in total. Its answer can be 64 KB. The code can be 32 KB.
- It can only set the fields the action lists. A price must be one that the gym offers now, so it cannot make up an amount.
- It gets only what the person who runs the action may read. Reading prices needs `products:read`.
- An automation cannot run it.
- When it fails, takes too long, or refuses, nothing changes. When the entry changed while it ran, the person gets `version_conflict`.
- Do not keep values between runs. The same sandbox can serve another person of the gym. Actions that read different facts never share one.

## Before it goes live

- Saving a draft loads the code and checks that each action has its function. Code that does not load is refused.
- The page of the app shows in words what each action reads and sets, for people who do not read code. The backend enforces the same lists.
- An agent can run an action on made-up values with the `try_action` tool. Nothing is saved.

## Where it runs

The sandbox is a Cloudflare [Dynamic Worker](https://developers.cloudflare.com/dynamic-workers/), through the `APP_CODE` binding. It needs the Workers Paid plan. Where the binding is missing, saving or running code answers `code_unavailable`, and the rest of the app works.

`apps/backend/scripts/sandbox.mjs` runs hostile code in the real runtime. **The local runtime does not enforce the CPU or memory limit.** An endless loop stops the local backend until you restart it. Cloudflare's servers do stop it.

| Part | Place |
| --- | --- |
| Sandbox | `apps/backend/src/sandbox/` |
| Rules | `apps/backend/src/organization/domain/objects/decide.ts`, `domain/apps/code.ts` |
| Screens | `apps/portal/src/features/apps/CodeEditor.tsx`, `AppCode.tsx` |
