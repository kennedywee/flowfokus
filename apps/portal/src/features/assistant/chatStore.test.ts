import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import type { Result } from "../../lib/result";
import { type ChatStore, createChatStore } from "./chatStore";

type Chat = Schemas["AssistantChat"];

const chat = (change: Partial<Chat> = {}): Chat => ({ id: "1", title: "Lockers", state: "working", problem: null, app: null, destination: null, messages: [], ...change });
const ok = (data: Chat): Result<Chat> => ({ ok: true, data });
const offline: Result<Chat> = { ok: false, error: { status: 502, code: "api_unreachable", message: "No answer" } };
const wait = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(done: () => boolean) {
  const limit = Date.now() + 5000;
  while (!done()) {
    if (Date.now() > limit) throw new Error("The chat did not get there in 5 seconds");
    await wait(1);
  }
}
const idle = (store: ChatStore) => until(() => store.snapshot().chat.state === "idle");

function storeWith(answers: Result<Chat>[], start = chat(), opened: number | null = 0) {
  const seen = { reads: 0, opened: [] as number[], previews: [] as string[] };
  const store = createChatStore({
    chat: start,
    every: 1,
    opened,
    onOpen: ({ id }) => seen.opened.push(id),
    onPreview: (id, page) => seen.previews.push(`${id}/${page}`),
    read: async () => answers[Math.min(seen.reads++, answers.length - 1)]!,
  });
  return { store, seen };
}

describe("an open chat", () => {
  test("reads until the assistant is done", async () => {
    const { store, seen } = storeWith([ok(chat()), ok(chat({ state: "idle" }))]);
    store.subscribe(() => undefined);
    await idle(store);
    expect(seen.reads).toBe(2);
  });

  test("does not read an idle chat, or a chat that nobody looks at", async () => {
    const done = storeWith([ok(chat())], chat({ state: "idle" }));
    done.store.subscribe(() => undefined);
    const left = storeWith([ok(chat())]);
    left.store.subscribe(() => undefined)();
    await wait();
    expect([done.seen.reads, left.seen.reads]).toEqual([0, 0]);
  });

  test("opens the preview of each new change once, and none that a person saw before", async () => {
    const withChange = (id: string, state: "waiting" | "dismissed" = "waiting"): Chat["messages"] => [
      { id, kind: "step", text: "", tool: "change_shape", state: "done", created_at: "", change: { id, title: "", facts: [], destructive: false, state, problem: null, ...(state === "waiting" ? { preview_pages: [{ slug: "desk", title: "Desk" }] } : {}) } },
    ];
    const next = [ok(chat({ messages: withChange("a") })), ok(chat({ messages: [...withChange("a", "dismissed"), ...withChange("b")], state: "idle" }))];
    const started = storeWith(next);
    started.store.subscribe(() => undefined);
    await idle(started.store);
    expect(started.seen.previews).toEqual(["a/desk", "b/desk"]);
    const loadedAgain = storeWith([], chat({ messages: withChange("b"), state: "idle" }), null);
    loadedAgain.store.subscribe(() => undefined);
    expect(loadedAgain.seen.previews).toEqual([]);
  });

  test("opens each new page once", async () => {
    const first = ok(chat({ destination: { id: 1, page: "new_form" } }));
    const { store, seen } = storeWith([first, first, ok(chat({ destination: { id: 2, page: "new_form" }, state: "idle" }))]);
    store.subscribe(() => undefined);
    await idle(store);
    expect(seen.opened).toEqual([1, 2]);
  });

  test("opens a page that came while nobody looked, and never one again", () => {
    const start = chat({ state: "idle", destination: { id: 3, page: "members" } });
    const [away, back, past] = [2, 3, null].map((opened) => storeWith([], start, opened));
    for (const { store } of [away!, back!, past!]) {
      store.subscribe(() => undefined)();
      store.subscribe(() => undefined);
    }
    expect([away, back, past].map((open) => open!.seen.opened)).toEqual([[3], [], []]);
  });

  test("keeps the messages and reads again after a failed read", async () => {
    const { store } = storeWith([offline, ok(chat({ title: "Back", state: "idle" }))]);
    const errors: (string | undefined)[] = [];
    store.subscribe(() => errors.push(store.snapshot().error?.code));
    await idle(store);
    expect(errors).toEqual(["api_unreachable", undefined]);
    expect(store.snapshot().chat.title).toBe("Back");
  });

  test("drops a read that is older than a sent message", async () => {
    const answers: ((result: Result<Chat>) => void)[] = [];
    const store = createChatStore({
      chat: chat(),
      every: 1,
      opened: 0,
      onOpen: () => undefined,
      read: () => new Promise((resolve) => void answers.push(resolve)),
    });
    store.subscribe(() => undefined);
    await until(() => answers.length === 1);
    store.receive(chat({ title: "Sent", state: "idle" }));
    answers[0]!(ok(chat({ title: "Old" })));
    await wait(5);
    expect(store.snapshot().chat.title).toBe("Sent");
  });
});

test("tells once when the assistant changed the shape, also when that was before the chat loaded", async () => {
  const change = (revision: number) => ({ id: `${revision}`, change: { shape_revision: revision } }) as unknown as Chat["messages"][number];
  let told = 0;
  const store = createChatStore({
    chat: chat({ messages: [change(3)] }),
    every: 1,
    opened: 0,
    shaped: 2,
    onOpen: () => undefined,
    onShaped: () => {
      told += 1;
    },
    read: async () => ok(chat({ state: "idle", messages: [change(3), change(4)] })),
  });
  store.subscribe(() => undefined);
  expect(told).toBe(1);
  await idle(store);
  expect(told).toBe(2);
});
