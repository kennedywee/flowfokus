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
  opened: number | null;
  onOpen: (destination: Schemas["AssistantDestination"]) => void;
  shaped?: number;
  onShaped?: () => void;
  every?: number;
}

export const LOST: Failure = { status: 0, code: "api_unreachable", message: "Flowfokus did not respond." };
const SLOWER_AFTER_FAILURE = 4;

const shapeRevision = ({ messages }: Chat) => Math.max(0, ...messages.map(({ change }) => change?.shape_revision ?? 0));

export function createChatStore({ chat, read, opened, onOpen, shaped = 0, onShaped, every = 1000 }: ChatSource): ChatStore {
  const listeners = new Set<() => void>();
  let current: ChatSnapshot = { chat, error: null };
  let turn = 0;
  let seen = opened ?? chat.destination?.id ?? 0;
  let shown = shaped;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function show(next: ChatSnapshot) {
    current = next;
    for (const listener of listeners) listener();
    openNew();
    showShape();
  }

  function showShape() {
    const revision = shapeRevision(current.chat);
    if (revision <= shown) return;
    shown = revision;
    onShaped?.();
  }

  function openNew() {
    const { destination } = current.chat;
    if (!destination || destination.id <= seen) return;
    seen = destination.id;
    onOpen(destination);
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
      openNew();
      showShape();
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
