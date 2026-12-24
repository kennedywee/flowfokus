import { Button } from "@/components/ui/button";
import { useToast } from "../../components/Toast";
import { sendAssistantMessage } from "../../lib/assistant.functions";
import { failureMessage } from "../../lib/format";
import { useIdempotencyKey } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { useAssistantPanel } from "./panel";
import { useScreen } from "./useScreen";
import { useStartChat } from "./useStartChat";

const MAX_PROBLEM = 500;

export function FixScreen({ title, problem, chatId }: { title: string; problem: string; chatId: string | null }) {
  const { slug } = useOrganization();
  const { allowed, state, show } = useAssistantPanel();
  const toast = useToast();
  const screen = useScreen();
  const start = useStartChat({});
  const [idempotencyKey] = useIdempotencyKey();
  if (!allowed) return null;
  async function fix() {
    const text = `Fix ${title}. It stopped with: ${problem.slice(0, MAX_PROBLEM)}`;
    const result = await (chatId ? sendAssistantMessage({ data: { slug, chatId, text, idempotencyKey, ...screen() } }) : start.send(text, idempotencyKey));
    if (!result.ok) return void toast.show({ tone: "error", title: "The assistant did not start", body: failureMessage(result.error) });
    // WHY: The broken preview still waits in this chat, so only the next one must open by itself.
    show({ open: true, chatId: result.data.id, opened: chatId ? null : 0, turn: state.turn + 1 });
  }
  return (
    <Button type="button" variant="secondary" size="compact" disabled={start.pending} onClick={() => void fix()}>
      Fix it
    </Button>
  );
}
