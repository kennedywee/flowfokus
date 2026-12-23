import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { saveAssistantPanel } from "../../lib/assistant-panel.functions";
import { useCan, useOrganization } from "../../lib/organization";
import type { AssistantPanel } from "../../lib/validate";

export interface PanelState extends AssistantPanel {
  app: { id: string; name: string } | null;
  savedDraft: string | null;
}

interface Panel {
  allowed: boolean;
  state: PanelState;
  show: (change: Partial<PanelState>) => void;
}

const PanelContext = createContext<Panel | null>(null);

export function AssistantPanelProvider({ start, children }: { start: AssistantPanel; children: ReactNode }) {
  const { slug, features } = useOrganization();
  const allowed = useCan()("settings:manage") && features.includes("apps") && features.includes("assistant");
  const [state, setState] = useState<PanelState>({ ...start, app: null, savedDraft: null });
  const latest = useRef(state);
  function show(change: Partial<PanelState>) {
    const next = { ...latest.current, ...change };
    latest.current = next;
    setState(next);
    const { open, chatId, opened } = next;
    saveAssistantPanel({ data: { slug, open, chatId, opened } }).catch(() => undefined);
  }
  return <PanelContext.Provider value={{ allowed, state: allowed ? state : { ...state, open: false }, show }}>{children}</PanelContext.Provider>;
}

export function useAssistantPanel(): Panel {
  const panel = useContext(PanelContext);
  if (!panel) throw new Error("useAssistantPanel must be used within an AssistantPanelProvider.");
  return panel;
}
