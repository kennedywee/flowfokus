import { startAssistantChat } from "../../lib/assistant.functions";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { useAssistantPanel } from "./panel";
import type { PanelState } from "./panelStore";
import { useScreen } from "./useScreen";

const sendStart = (input: Parameters<typeof startAssistantChat>[0]["data"]) => startAssistantChat({ data: input });

export function useStartChat({ app = null, onStarted }: { app?: PanelState["app"]; onStarted?: (chatId: string) => void }) {
  const { slug } = useOrganization();
  const { show } = useAssistantPanel();
  const screen = useScreen();
  const { run, pending, error } = useAction(sendStart);
  async function send(text: string, idempotencyKey: string) {
    const result = await run({ slug, text, idempotencyKey, ...(app ? { app_id: app.id } : {}), ...screen() });
    if (result.ok) {
      show({ chatId: result.data.id, opened: 0, app: null, asking: null, part: null });
      onStarted?.(result.data.id);
    }
    return result;
  }
  return { send, pending, error };
}
