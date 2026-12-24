import { useState, useSyncExternalStore } from "react";
import { useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { FormNotice } from "../../components/FormNotice";
import { confirmAssistantChange, dismissAssistantChange, getAssistantChat, sendAssistantMessage, stopAssistantChat } from "../../lib/assistant.functions";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { createChatStore } from "./chatStore";
import { Composer } from "./Composer";
import { draftKey } from "./draft";
import { Messages } from "./Messages";
import { useAssistantPanel } from "./panel";
import { useLeavePreview } from "./useLeavePreview";
import { useScreen } from "./useScreen";

const sendMessage = (input: Parameters<typeof sendAssistantMessage>[0]["data"]) => sendAssistantMessage({ data: input });
const sendStop = (input: Parameters<typeof stopAssistantChat>[0]["data"]) => stopAssistantChat({ data: input });
const sendAnswer = ({ answer, ...input }: Parameters<typeof confirmAssistantChange>[0]["data"] & { answer: "confirm" | "dismiss" }) =>
  answer === "confirm" ? confirmAssistantChange({ data: input }) : dismissAssistantChange({ data: input });

export function Conversation({
  chat: loaded,
  opened,
  onOpen,
  onPreview,
}: {
  chat: Schemas["AssistantChat"];
  opened: number | null;
  onOpen: (destination: Schemas["AssistantDestination"]) => void;
  onPreview: (changeId: string, page: string) => void;
}) {
  const { slug, shape } = useOrganization();
  const { state, show } = useAssistantPanel();
  const screen = useScreen();
  const leavePreview = useLeavePreview();
  const target = { slug, chatId: loaded.id };
  const router = useRouter();
  const [store] = useState(() =>
    createChatStore({
      chat: loaded,
      opened,
      read: () => getAssistantChat({ data: target }),
      onOpen,
      onPreview,
      shaped: shape?.revision ?? 0,
      onShaped: () => void router.invalidate({ sync: true }),
    }),
  );
  const { chat, error } = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const send = useAction(sendMessage);
  const stop = useAction(sendStop);
  const change = useAction(sendAnswer);

  async function submit(text: string, idempotencyKey: string) {
    const result = await send.run({ ...target, text, idempotencyKey, ...screen() });
    if (!result.ok) return result;
    show({ part: null });
    store.receive(result.data);
    return result;
  }
  async function halt() {
    const result = await stop.run(target);
    if (result.ok) store.receive(result.data);
  }
  async function answerChange(changeId: string, answer: "confirm" | "dismiss") {
    const result = await change.run({ ...target, changeId, answer });
    const latest = result.ok ? result : await getAssistantChat({ data: target }).catch(() => null);
    if (result.ok) await leavePreview(changeId);
    if (latest?.ok) store.receive(latest.data);
  }

  return (
    <>
      <Messages chat={chat} onOpen={onOpen} onPreview={onPreview} onAnswer={answerChange} draftSaved={chat.destination !== null && draftKey(chat.id, chat.destination) === state.savedDraft} />
      {change.error ? <FormNotice title="The change was not answered" error={change.error} /> : null}
      {error ? <FormNotice title="The chat is not up to date" error={error} /> : null}
      {send.error ? <FormNotice title="The message was not sent" error={send.error} /> : null}
      {stop.error ? <FormNotice title="The assistant was not stopped" error={stop.error} /> : null}
      <Composer placeholder="Reply" disabled={send.pending} onSend={submit} onStop={chat.state === "working" ? () => void halt() : undefined} />
    </>
  );
}
