import type { Schemas } from "@flowfokus/api";
import { FormNotice } from "../../components/FormNotice";
import { startAssistantChat } from "../../lib/assistant.functions";
import { formatWhen } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { Section } from "../members/Section";
import { Composer } from "./Composer";
import { budgetText } from "./facts";
import type { PanelState } from "./panel";

const sendStart = (input: Parameters<typeof startAssistantChat>[0]["data"]) => startAssistantChat({ data: input });

export function NewChat({
  assistant,
  app,
  onChat,
}: {
  assistant: Schemas["Assistant"];
  app: PanelState["app"];
  onChat: (chatId: string, opened: number | null) => void;
}) {
  const { slug, timezone } = useOrganization();
  const start = useAction(sendStart);
  if (!assistant.available) {
    return (
      <p className="assistant__wait" role="status">
        The assistant is not connected yet.
      </p>
    );
  }
  async function send(text: string, idempotencyKey: string) {
    const result = await start.run({ slug, text, idempotencyKey, ...(app ? { app_id: app.id } : {}) });
    if (result.ok) onChat(result.data.id, 0);
    return result;
  }
  return (
    <>
      <div className="assistant__chats">
        {assistant.chats.length ? (
          <Section id="assistant-chats" title="Your chats" action={<span className="chat-budget">{budgetText(assistant.budget)}</span>}>
            <ul className="app-outline">
              {assistant.chats.map(({ id, title, updated_at }) => (
                <li key={id}>
                  <button type="button" className="chat-link" onClick={() => onChat(id, null)}>
                    <span className="chat-link__title">{title}</span>
                    <span className="chat-link__when">{formatWhen(updated_at, timezone)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
      </div>
      {start.error ? <FormNotice title="The chat did not start" error={start.error} /> : null}
      <Composer placeholder={app ? `Describe the change to ${app.name}` : "What do you want to set up?"} disabled={start.pending} onSend={send} />
    </>
  );
}
