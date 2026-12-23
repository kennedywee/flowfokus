import type { Schemas } from "@flowfokus/api";
import type { Failure, Result } from "../../lib/result";

type Chat = Schemas["AssistantChat"];

interface ChatSnapshot {
  chat: Chat;
  error: Failure | null;
}

export interface ChatStore {
  subscribe: (listener: () => void) => () => void;
  snapshot: () => ChatSnapshot;
  receive: (chat: Chat) => void;
}

interface ChatSource {
  chat: Chat;
  read: () => Promise<Result<Chat>>;
  onDraft: () => void;
  every?: number;
}

const LOST: Failure = { status: 0, code: "api_unreachable", message: "Flowfokus did not respond." };
const SLOWER_AFTER_FAILURE = 4;

export function createChatStore({ chat, read, onDraft, every = 1000 }: ChatSource): ChatStore {
  const listeners = new Set<() => void>();
  let current: ChatSnapshot = { chat, error: null };
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function show(next: ChatSnapshot) {
    const before = current.chat.app;
    current = next;
    for (const listener of listeners) listener();
    const { app } = next.chat;
    if (app && (app.id !== before?.id || app.revision !== before.revision)) onDraft();
  }

  function schedule() {
    clearTimeout(timer);
    if (listeners.size === 0 || current.chat.state !== "working") return;
    timer = setTimeout(() => void poll(), current.error ? every * SLOWER_AFTER_FAILURE : every);
  }

  async function poll() {
    const asked = turn;
    const result = await read().catch(() => ({ ok: false as const, error: LOST }));
    // WHY: A person sent or stopped while this read was on its way, so its answer is older than what the screen shows.
    if (asked !== turn) return;
    show(result.ok ? { chat: result.data, error: null } : { ...current, error: result.error });
    schedule();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      schedule();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          turn += 1;
          clearTimeout(timer);
        }
      };
    },
    snapshot: () => current,
    receive(next) {
      turn += 1;
      show({ chat: next, error: null });
      schedule();
    },
  };
}
