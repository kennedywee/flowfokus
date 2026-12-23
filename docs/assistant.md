# Assistant

The assistant is an AI chat in the portal. Staff describe an app, and it saves a draft. A person looks at the draft beside the chat and applies it. `apps/backend/src/assistant/` holds it. [Apps](apps.md) has the rules for drafts.

```mermaid
flowchart LR
  person["Staff in the portal"] --> chats["Assistant object<br/>chats, budget"]
  chats --> model["Claude"]
  model -- "asks for a tool" --> chats
  chats -- "as that person" --> gym["Organization object<br/>app tools"]
  gym --> draft["Draft"]
  draft --> person
```

## Who can use it

- The gym needs the `apps` and `assistant` features. The person needs `settings:manage`.
- A person sees only the chats that they started.
- A tool runs with the permissions of the person who wrote the message. It refuses a message older than 15 minutes.

## What the model receives

- The messages of the chat, and app designs: objects, fields, and manifests.
- Never entries, members, sales, prices, or staff names. No tool returns them.
- Staff can type anything into a chat, and the model receives that text.

It can save drafts. It cannot apply, restore, or archive an app, or run an action on real entries. So text that members write never reaches it, and a bad answer changes nothing until a person applies it. Version history marks a draft that the assistant saved.

## Budget

Each gym can spend US$10 in a calendar month (UTC), counted from the tokens of each answer.

- Before a request, the budget holds the highest cost that it can have. After the answer, the real cost replaces the hold.
- An answer that is stopped or cut off keeps its hold, because its real cost is not known.
- A request that does not fit in the rest of the budget is refused. The gym can use the assistant again next month.

## The model

| Setting | Effect |
| --- | --- |
| `ANTHROPIC_API_KEY` | Connects the assistant. Without it, the API reports `available: false` and the portal offers no new chat. |
| `ASSISTANT_MODEL` | The model name. The default is `claude-opus-5-6`, which needs 30-day data retention at Anthropic. |

Chats run on Pi Durable, which continues an answer after a restart. It is experimental, so its version is pinned.
