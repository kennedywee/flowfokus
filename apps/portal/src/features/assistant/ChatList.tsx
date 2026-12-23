import type { ReactNode } from "react";
import type { Schemas } from "@flowfokus/api";
import { formatWhen } from "../../lib/format";
import { useOrganization } from "../../lib/organization";
import { Section } from "../members/Section";
import { budgetText } from "./facts";

export function ChatList({
  assistant: { chats, budget },
  children,
}: {
  assistant: Schemas["Assistant"];
  children: (chatId: string, row: ReactNode) => ReactNode;
}) {
  const { timezone } = useOrganization();
  if (chats.length === 0) return null;
  return (
    <Section id="assistant-chats" title="Your chats" action={<span className="chat-budget">{budgetText(budget)}</span>}>
      <ul className="app-outline">
        {chats.map(({ id, title, updated_at }) => (
          <li key={id}>
            {children(
              id,
              <>
                <span className="chat-link__title">{title}</span>
                <span className="chat-link__when">{formatWhen(updated_at, timezone)}</span>
              </>,
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}
