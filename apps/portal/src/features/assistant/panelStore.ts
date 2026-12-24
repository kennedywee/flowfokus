import type { AssistantPanel } from "../../lib/validate";

export interface PanelState extends AssistantPanel {
  app: { id: string; name: string } | null;
  savedDraft: string | null;
  asking: string | null;
  part: { text: string; path: string } | null;
  turn: number;
}

interface PanelSource {
  start: AssistantPanel;
  save: (panel: AssistantPanel) => void;
  watchPageChat: (listener: (chatId: string) => void) => () => void;
}

export interface PanelStore {
  subscribe: (listener: () => void) => () => void;
  snapshot: () => PanelState;
  show: (change: Partial<PanelState>) => void;
}

export function pageChatId(pathname: string, slug: string): string | null {
  const start = `/${slug}/assistant/`;
  return pathname.startsWith(start) ? pathname.slice(start.length).replace(/\/$/, "") || null : null;
}

export function createPanelStore({ start, save, watchPageChat }: PanelSource): PanelStore {
  const listeners = new Set<() => void>();
  let state: PanelState = { ...start, app: null, savedDraft: null, asking: null, part: null, turn: 0 };
  let unwatch: (() => void) | undefined;

  function show(change: Partial<PanelState>) {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
    const { open, chatId, opened } = state;
    save({ open, chatId, opened });
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      unwatch ??= watchPageChat((chatId) => {
        if (chatId !== state.chatId) show({ chatId, opened: null, app: null });
      });
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        unwatch?.();
        unwatch = undefined;
      };
    },
    snapshot: () => state,
    show,
  };
}
