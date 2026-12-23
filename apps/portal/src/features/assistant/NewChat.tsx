import type { Schemas } from "@flowfokus/api";
import { DetailHero, DetailLayout } from "@/components/parts/DetailLayout";
import type { Result } from "../../lib/result";
import { DidNotLoad } from "../build/States";
import { PastChats, StartChat } from "./StartChat";

export function NewChat({ assistant, app }: { assistant: Result<Schemas["Assistant"]>; app: Schemas["AppSummary"] | null }) {
  return (
    <DetailLayout record="app">
      <DetailHero title={app ? `Change ${app.name}` : "Assistant"} />
      {assistant.ok ? null : <DidNotLoad error={assistant.error} title="The assistant did not load" />}
      {assistant.ok && !assistant.data.available ? <p role="status">The assistant is not connected yet.</p> : null}
      {assistant.ok && assistant.data.available ? (
        <>
          <StartChat key={app?.id} appId={app?.id} />
          <PastChats assistant={assistant.data} />
        </>
      ) : null}
    </DetailLayout>
  );
}
