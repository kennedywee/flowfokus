import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import type { Result } from "../../lib/result";
import { createChatStore } from "./chatStore";

type Chat = Schemas["AssistantChat"];

const chat = (change: Partial<Chat> = {}): Chat => ({ id: "1", title: "Lockers", state: "working", problem: null, app: null, messages: [], ...change });
const ok = (data: Chat): Result<Chat> => ({ ok: true, data });
const offline: Result<Chat> = { ok: false, error: { status: 502, code: "api_unreachable", message: "No answer" } };
const wait = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));

function storeWith(answers: Result<Chat>[], start = chat()) {
  const seen = { reads: 0, drafts: 0 };
  const store = createChatStore({
    chat: start,
    every: 1,
    onDraft: () => (seen.drafts += 1),
    read: async () => answers[Math.min(seen.reads++, answers.length - 1)]!,
  });
  return { store, seen };
}

describe("an open chat", () => {
  test("reads until the assistant is done", async () => {
    const { store, seen } = storeWith([ok(chat()), ok(chat({ state: "idle" }))]);
    store.subscribe(() => undefined);
    await wait();
    expect(store.snapshot().chat.state).toBe("idle");
    expect(seen.reads).toBe(2);
  });

  test("does not read an idle chat, or a chat that nobody looks at", async () => {
    const idle = storeWith([ok(chat())], chat({ state: "idle" }));
    idle.store.subscribe(() => undefined);
    const left = storeWith([ok(chat())]);
    left.store.subscribe(() => undefined)();
    await wait();
    expect([idle.seen.reads, left.seen.reads]).toEqual([0, 0]);
  });

  test("asks for the preview once for each saved draft", async () => {
    const saved = ok(chat({ app: { id: "a", revision: 1 } }));
    const { store, seen } = storeWith([saved, saved, ok(chat({ app: { id: "a", revision: 2 }, state: "idle" }))]);
    store.subscribe(() => undefined);
    await wait();
    expect(seen.drafts).toBe(2);
  });

  test("keeps the messages and reads again after a failed read", async () => {
    const { store } = storeWith([offline, ok(chat({ title: "Back", state: "idle" }))]);
    const errors: (string | undefined)[] = [];
    store.subscribe(() => errors.push(store.snapshot().error?.code));
    await wait(50);
    expect(errors).toEqual(["api_unreachable", undefined]);
    expect(store.snapshot().chat.title).toBe("Back");
  });

  test("drops a read that is older than a sent message", async () => {
    let answer: (result: Result<Chat>) => void = () => undefined;
    const store = createChatStore({
      chat: chat(),
      every: 1,
      onDraft: () => undefined,
      read: () => new Promise((resolve) => (answer = resolve)),
    });
    store.subscribe(() => undefined);
    await wait(5);
    store.receive(chat({ title: "Sent", state: "idle" }));
    answer(ok(chat({ title: "Old" })));
    await wait(5);
    expect(store.snapshot().chat.title).toBe("Sent");
  });
});
