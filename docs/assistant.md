# Assistant

The assistant is an AI chat. It has its own page in the sidebar, and a panel beside every other portal page. It can do what the person can do: answer questions about the business's records, change the shape of the software, fill in a new page, and prepare a change to the records. A person saves the page or confirms the change. `apps/backend/src/assistant/` holds the chats.

```mermaid
flowchart LR
  person["Staff in the portal"] --> chats["Assistant object<br/>chats, budget"]
  chats --> model["Claude"]
  model -- "asks for a tool" --> chats
  chats -- "reads as that person" --> gym["Organization object<br/>records, app tools"]
  gym -- "records and drafts" --> chats
  chats -- "page or change" --> person
  person -- "confirms" --> gym
```

## What it can do

| Tool | The portal opens | Saved |
| --- | --- | --- |
| `draft_form`, `draft_metaobject`, `draft_product`, `draft_program` | The New page, filled in | Nothing, until a person saves the page |
| `create_app_draft`, `save_app_draft` | The preview of the app | An app draft. A person applies it, or confirms that the assistant does |
| `start_shape`, `change_shape` | Nothing. The sidebar and the pages change in place | The [shape](shape.md), live at once with Undo in the chat. A change that undo cannot take back waits for a person |
| `open_page`, `open_app_page`, `open_record` | A page of the sidebar, a page of an app, or a record | Nothing |

- `domain/apps/page-tools.ts` checks a draft and returns it. The chat keeps the last one as its `destination`, with an `id` that goes up. The portal opens each new `id` once.
- The New page reads its draft from the chat, through `?draft=<chat>-<id>` in its address. If the page has unsaved edits, the portal asks before it replaces them. After a save, the chat stops offering that draft.
- The page and the panel share the same chats. When a chat on the assistant page opens another page, it goes on in the panel there.
- A tool needs the permission of its page.
- For a request such as "turn this into a golf club", it starts from the closest [blueprint](apps.md#where-it-lives) and changes it to fit the business.
- The assistant never makes up a price, a date, or a time. It leaves them for the person, like the location, the coaches, and selected programs.

## Changing a screen

- On an app page, a new chat in the panel asks what should change on that page. A page of a separate app ties the chat to that app. Each message from the panel carries the address of the open page. **Point at a part** adds the words on that part.
- A waiting change to the shape that adds or changes pages has a preview, at `/preview/<chat>/<change>/<page>`. The portal opens it once. It shows real records, and the entries that the change adds. Nothing on it saves.
- **Keep** confirms the change and **Discard** dismisses it, as on the card in the chat. A next message can ask for something different, and that preview replaces the first.
- When a view fails, **Fix it** sends the error and the page to the assistant.

## Records and changes

`bun run contract:types` writes the staff API as a list of actions, `packages/api/src/staff-actions.json`. The assistant works from that list, so a new endpoint needs no new tool. `gateway/as-staff.ts` sends each request as that person, and the route checks their permissions.

| Tool | What it does |
| --- | --- |
| `read_records` | Runs a `GET` action. It can filter a list, and cuts a long one |
| `total_records` | Counts, adds up, and groups a list in code. The model never adds up numbers |
| `describe_action` | Shows what a change needs |
| `propose_change` | Checks a change against the contract, and puts it in the chat |

- A proposed change waits in the chat with Confirm and Dismiss. Nothing changes before a person confirms it.
- The card shows the real request, with names in place of ids and the values that it replaces. It does not come from what the model says about it. A change with an id that has no name is refused.
- To apply an app, the card lists what the draft changes. When the draft changes after that, the confirmation is refused.
- Confirm sends the request with the session of the person, so their permissions of that moment count. Its idempotency key stays the same, so a second try does not record a payment twice.
- After the last open change is confirmed, the assistant hears the result and can go on with the next step.
- A change waits for a day. A change from a later message closes the ones that still wait, so an old version cannot be confirmed.
- The chat keeps each change and its result.
- When a person undoes a change to the shape, or restores a version from after it, the assistant hears it with the next message.

## Who can use it

- Every business has it. The person needs `settings:manage`.
- A person sees only the chats that they started.
- A tool runs with the permissions of the person who wrote the message. It refuses a message older than 15 minutes.

## What the model receives

- The messages of the chat, the date of today, the address of the open page, the words on a part that the person points at, and app designs.
- The records that it reads for a question: members, sales, programs, products, forms, entries, bookings, and staff. This includes names, emails, and form answers.
- Never the link of an invitation, or any other field that ends in `url`.

Members write some of that text, such as names and form answers. It can try to give the model instructions. So by itself the model can only save an app draft, or make a change to the shape that undo takes back. Every other change needs a person.

## Budget

Each business can spend US$10 in a calendar month (UTC), counted from the tokens of each answer.

- Before a request, the budget holds the highest cost that it can have. After the answer, the real cost replaces the hold.
- An answer that is stopped or cut off keeps its hold, because its real cost is not known.
- A request that does not fit in the rest of the budget is refused. The business can use the assistant again next month.

## The model

| Setting | Effect |
| --- | --- |
| `ANTHROPIC_API_KEY` | Connects the assistant. Without it, the API reports `available: false` and the portal offers no new chat. |
| `ASSISTANT_MODEL` | The model name. The default is `claude-haiku-5-5`. |

Chats run on Pi Durable, which continues an answer after a restart. It is experimental, so its version is pinned.
