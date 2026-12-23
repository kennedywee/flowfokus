import { useState, useSyncExternalStore } from "react";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { buttonVariants } from "@/components/ui/button";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { FormNotice } from "../../components/FormNotice";
import { FailureNotice } from "../../components/ui";
import { getAssistantChat, sendAssistantMessage, stopAssistantChat } from "../../lib/assistant.functions";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { AppPage } from "../apps/AppPage";
import { createChatStore } from "./chatStore";
import { Composer } from "./Composer";
import type { Preview } from "./load";
import { Messages } from "./Messages";

const sendMessage = (input: Parameters<typeof sendAssistantMessage>[0]["data"]) => sendAssistantMessage({ data: input });
const sendStop = (input: Parameters<typeof stopAssistantChat>[0]["data"]) => stopAssistantChat({ data: input });

type Side = "chat" | "preview";

export function ChatPage({ chat: loaded, preview }: { chat: Schemas["AssistantChat"]; preview: Result<Preview> | null }) {
  const { slug } = useOrganization();
  const router = useRouter();
  const target = { slug, chatId: loaded.id };
  const [store] = useState(() =>
    createChatStore({
      chat: loaded,
      read: () => getAssistantChat({ data: target }),
      onDraft: () => void router.invalidate(),
    }),
  );
  const { chat, error } = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const send = useAction(sendMessage);
  const stop = useAction(sendStop);
  const [side, setSide] = useState<Side>("chat");

  async function submit(text: string, idempotencyKey: string) {
    const result = await send.run({ ...target, text, idempotencyKey });
    if (result.ok) store.receive(result.data);
    return result;
  }
  async function halt() {
    const result = await stop.run(target);
    if (result.ok) store.receive(result.data);
  }

  return (
    <div className="chat" data-side={side} data-preview={preview ? "" : undefined}>
      {preview ? (
        <SegmentedControl className="chat__sides" aria-label="Show" value={side} onValueChange={(value) => setSide(value as Side)}>
          <SegmentedControlItem value="chat">Chat</SegmentedControlItem>
          <SegmentedControlItem value="preview">Preview</SegmentedControlItem>
        </SegmentedControl>
      ) : null}
      <section className="chat__talk" aria-label={chat.title}>
        <Messages chat={chat} />
        {error ? <FormNotice title="The chat is not up to date" error={error} /> : null}
        {send.error ? <FormNotice title="The message was not sent" error={send.error} /> : null}
        {stop.error ? <FormNotice title="The assistant was not stopped" error={stop.error} /> : null}
        <Composer
          label="Message to the assistant"
          placeholder="Reply"
          disabled={send.pending}
          onSend={submit}
          onStop={chat.state === "working" ? () => void halt() : undefined}
        />
      </section>
      {preview ? (
        <section className="chat__preview" aria-label="Preview">
          {preview.ok ? <AppPreview preview={preview.data} /> : <FailureNotice error={preview.error} title="The preview did not load" />}
        </section>
      ) : null}
    </div>
  );
}

function AppPreview({ preview: { app, pages, page, view } }: { preview: Preview }) {
  const { slug } = useOrganization();
  const navigate = useNavigate();
  return (
    <>
      <div className="chat__pages">
        {pages.length > 1 ? (
          <SegmentedControl
            aria-label="Page"
            value={page}
            onValueChange={(value) => void navigate({ to: ".", search: { page: String(value) }, replace: true })}
          >
            {pages.map(({ slug: key, title }) => (
              <SegmentedControlItem key={key} value={key}>
                {title}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        ) : null}
        <Link to="/$org/apps/$appId" params={{ org: slug, appId: app.id }} className={buttonVariants({ variant: "ghost", size: "compact" })}>
          Open app
        </Link>
      </div>
      {view.ok ? <AppPage key={`${app.slug}/${page}`} view={view.data} /> : <FailureNotice error={view.error} title="The preview did not load" />}
    </>
  );
}
