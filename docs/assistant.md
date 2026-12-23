# Assistant

The assistant is an AI chat in a panel beside every portal page. Staff say what they want to set up. The assistant fills in the right page, and the portal opens it. A person checks the page and saves it. `apps/backend/src/assistant/` holds the chats.

```mermaid
flowchart LR
  person["Staff in the portal"] --> chats["Assistant object<br/>chats, budget"]
  chats --> model["Claude"]
  model -- "asks for a tool" --> chats
  chats -- "as that person" --> gym["Organization object<br/>tools"]
  gym -- "page and draft" --> chats
  chats -- "destination" --> person
```

## What it can do

| Tool | The portal opens | Saved |
| --- | --- | --- |
| `draft_form`, `draft_metaobject`, `draft_product`, `draft_program` | The New page, filled in | Nothing, until a person saves the page |
| `create_app_draft`, `save_app_draft` | The preview of the app | An app draft. A person applies it |
| `open_page` | A page of the sidebar | Nothing |

- `domain/apps/page-tools.ts` checks a draft and returns it. The chat keeps the last one as its `destination`, with an `id` that goes up. The portal opens each new `id` once.
- The New page reads its draft from the chat, through `?draft=<chat>-<id>` in its address. If the page has unsaved edits, the portal asks before it replaces them.
- A tool needs the feature and permission of its page.
- The assistant never makes up a price, a date, or a time. It leaves them for the person, like the location, the coaches, and selected programs.
- It cannot change a product, program, form, or metaobject that exists.

## Who can use it

- The gym needs the `apps` and `assistant` features. The person needs `settings:manage`.
- A person sees only the chats that they started.
- A tool runs with the permissions of the person who wrote the message. It refuses a message older than 15 minutes.

## What the model receives

- The messages of the chat, the date of today, and app designs: objects, fields, and manifests.
- Never entries, members, sales, products, programs, forms, prices, or staff names. No tool returns them.
- Staff can type anything into a chat, and the model receives that text.

The only thing it saves is an app draft. It cannot apply, restore, or archive an app, or run an action on real entries. So text that members write never reaches it, and a bad answer changes nothing until a person applies it. Version history marks a draft that the assistant saved.

## Budget

Each gym can spend US$10 in a calendar month (UTC), counted from the tokens of each answer.

- Before a request, the budget holds the highest cost that it can have. After the answer, the real cost replaces the hold.
- An answer that is stopped or cut off keeps its hold, because its real cost is not known.
- A request that does not fit in the rest of the budget is refused. The gym can use the assistant again next month.

## The model

| Setting | Effect |
| --- | --- |
| `ANTHROPIC_API_KEY` | Connects the assistant. Without it, the API reports `available: false` and the portal offers no new chat. |
| `ASSISTANT_MODEL` | The model name. The default is `claude-haiku-5-5`. |

Chats run on Pi Durable, which continues an answer after a restart. It is experimental, so its version is pinned.
