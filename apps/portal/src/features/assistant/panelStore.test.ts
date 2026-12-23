import { expect, test } from "bun:test";
import type { AssistantPanel } from "../../lib/validate";
import { createPanelStore, pageChatId } from "./panelStore";

function panel(start: AssistantPanel) {
  const saved: AssistantPanel[] = [];
  let arrive: (chatId: string) => void = () => undefined;
  const store = createPanelStore({
    start,
    save: (next) => saved.push(next),
    watchPageChat: (listener) => {
      arrive = listener;
      return () => undefined;
    },
  });
  store.subscribe(() => undefined);
  return { store, saved, arrive: (chatId: string) => arrive(chatId) };
}

test("the panel takes over the chat of the full page", () => {
  const { store, saved, arrive } = panel({ open: false, chatId: "1", opened: 3 });
  arrive("2");
  expect(store.snapshot()).toMatchObject({ open: false, chatId: "2", opened: null });
  expect(saved).toEqual([{ open: false, chatId: "2", opened: null }]);
});

test("a chat that just started keeps what it opened", () => {
  const { store, saved, arrive } = panel({ open: false, chatId: null, opened: null });
  store.show({ chatId: "2", opened: 0 });
  arrive("2");
  expect(store.snapshot()).toMatchObject({ chatId: "2", opened: 0 });
  expect(saved).toHaveLength(1);
});

test("only the address of a chat page names a chat", () => {
  expect(["/gym/assistant/12", "/gym/assistant/12/", "/gym/assistant", "/gym/assistant/", "/spa/assistant/12", "/gym/members/12"].map((path) => pageChatId(path, "gym"))).toEqual([
    "12", "12", null, null, null, null,
  ]);
});
