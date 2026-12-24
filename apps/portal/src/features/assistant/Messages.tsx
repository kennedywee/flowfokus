import type { ComponentProps } from "react";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { ChangeCard } from "./ChangeCard";
import { destinationText, problemText, stepText, withoutRepeatedSteps } from "./facts";

type Chat = Schemas["AssistantChat"];
const icon = { "aria-hidden": true, focusable: false } as const;

const WRITER: Record<string, string> = { person: "You", assistant: "Assistant" };

export function Messages({
  chat,
  onOpen,
  onAnswer,
  onPreview,
  draftSaved = false,
}: {
  chat: Pick<Chat, "messages" | "state" | "problem" | "destination">;
  onOpen: (destination: Schemas["AssistantDestination"]) => void;
  onAnswer?: ComponentProps<typeof ChangeCard>["onAnswer"];
  onPreview?: ComponentProps<typeof ChangeCard>["onPreview"];
  draftSaved?: boolean;
}) {
  const { destination } = chat;
  const draft = draftSaved || destination?.saved ? null : destinationText(destination?.page);
  const working = chat.state === "working";
  const messages = withoutRepeatedSteps(chat.messages);
  const stepRuns = messages.some(({ kind, state }) => kind === "step" && state === "running");
  return (
    <div className="messages" role="log" aria-label="Messages" aria-busy={working || undefined} tabIndex={0}>
      <ol className="messages__list">
        {messages.map((message) => (
          <li key={message.id} className="message" data-kind={message.change ? "change" : message.kind} data-state={message.state}>
            {message.change ? (
              <ChangeCard change={message.change} onAnswer={onAnswer} onPreview={onPreview} />
            ) : message.kind === "step" ? (
              <>
                {message.state === "running" ? <span className="spinner" aria-hidden="true" /> : <Icon name={message.state === "failed" ? "close" : "check"} {...icon} />}
                {stepText(message)}
              </>
            ) : (
              <>
                <span className="visually-hidden">{WRITER[message.kind] ?? "Assistant"}: </span>
                {message.text}
              </>
            )}
          </li>
        ))}
        {working && !stepRuns ? (
          <li className="message" data-kind="step">
            <span className="spinner" aria-hidden="true" />
            Working…
          </li>
        ) : null}
        {chat.problem ? (
          <li className="message" data-kind="problem">
            {problemText(chat.problem)}.
          </li>
        ) : null}
        {destination && draft && !working ? (
          <li>
            <Button type="button" variant="secondary" size="compact" onClick={() => onOpen(destination)}>
              {draft}
            </Button>
          </li>
        ) : null}
      </ol>
    </div>
  );
}
