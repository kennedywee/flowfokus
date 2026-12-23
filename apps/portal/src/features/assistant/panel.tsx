import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { useMatches, useRouter } from "@tanstack/react-router";
import { saveAssistantPanel } from "../../lib/assistant-panel.functions";
import { useCan, useOrganization } from "../../lib/organization";
import { type AssistantPanel, isChatId } from "../../lib/validate";
import { createPanelStore, pageChatId, type PanelState } from "./panelStore";

interface Panel {
  allowed: boolean;
  onPage: boolean;
  state: PanelState;
  show: (change: Partial<PanelState>) => void;
}

const PanelContext = createContext<Panel | null>(null);

export function AssistantPanelProvider({ start, children }: { start: AssistantPanel; children: ReactNode }) {
  const { slug } = useOrganization();
  const allowed = useCan()("settings:manage");
  const router = useRouter();
  const onPage = useMatches({ select: (matches) => matches.some(({ routeId }) => routeId.startsWith("/$org/assistant/")) });
  const [store] = useState(() =>
    createPanelStore({
      start,
      save: (panel) => void saveAssistantPanel({ data: { slug, ...panel } }).catch(() => undefined),
      watchPageChat(listener) {
        const tell = () => {
          const chatId = pageChatId(router.state.location.pathname, slug);
          if (isChatId(chatId)) listener(chatId);
        };
        tell();
        return router.subscribe("onResolved", tell);
      },
    }),
  );
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const shown = allowed && !onPage ? state : { ...state, open: false };
  return <PanelContext.Provider value={{ allowed, onPage, state: shown, show: store.show }}>{children}</PanelContext.Provider>;
}

export function useAssistantPanel(): Panel {
  const panel = useContext(PanelContext);
  if (!panel) throw new Error("useAssistantPanel must be used within an AssistantPanelProvider.");
  return panel;
}
