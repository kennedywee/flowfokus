import { Link, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { FormNotice } from "../../components/FormNotice";
import { startAssistantChat } from "../../lib/assistant.functions";
import { formatWhen } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { Section } from "../members/Section";
import { Composer } from "./Composer";
import { budgetText } from "./facts";

const sendStart = (input: Parameters<typeof startAssistantChat>[0]["data"]) => startAssistantChat({ data: input });

export function StartChat({ appId }: { appId?: string }) {
  const { slug } = useOrganization();
  const navigate = useNavigate();
  const start = useAction(sendStart);
  async function send(text: string, idempotencyKey: string) {
    const result = await start.run({ slug, text, idempotencyKey, ...(appId ? { app_id: appId } : {}) });
    if (result.ok) await navigate({ to: "/$org/assistant/$chatId", params: { org: slug, chatId: result.data.id } });
    return result;
  }
  return (
    <div className="chat-start">
      <Composer
        label="Message to the assistant"
        placeholder={appId ? "Describe the change" : "Describe the app you want"}
        disabled={start.pending}
        onSend={send}
      />
      {start.error ? <FormNotice title="The chat did not start" error={start.error} /> : null}
    </div>
  );
}

export function PastChats({ assistant }: { assistant: Schemas["Assistant"] }) {
  const { slug, timezone } = useOrganization();
  if (!assistant.chats.length) return null;
  return (
    <Section id="assistant-chats" title="Your chats" action={<span className="chat-budget">{budgetText(assistant.budget)}</span>}>
      <ul className="app-outline">
        {assistant.chats.map(({ id, title, updated_at }) => (
          <li key={id}>
            <Link to="/$org/assistant/$chatId" params={{ org: slug, chatId: id }} className="chat-link">
              <span className="chat-link__title">{title}</span>
              <span className="chat-link__when">{formatWhen(updated_at, timezone)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
