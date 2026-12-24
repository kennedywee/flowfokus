import { useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { FormNotice } from "../../components/FormNotice";
import { PageActions } from "../../components/PageActions";
import { confirmAssistantChange, dismissAssistantChange } from "../../lib/assistant.functions";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { AppPage } from "../apps/AppPage";
import { useAssistantPanel } from "./panel";
import { useLeavePreview } from "./useLeavePreview";

const sendAnswer = ({ answer, ...input }: Parameters<typeof confirmAssistantChange>[0]["data"] & { answer: "keep" | "discard" }) =>
  answer === "keep" ? confirmAssistantChange({ data: input }) : dismissAssistantChange({ data: input });

export function ChangePreview({ preview, chatId, changeId }: { preview: Schemas["ShapePreview"]; chatId: string; changeId: string }) {
  const { slug } = useOrganization();
  const { show, state } = useAssistantPanel();
  const leave = useLeavePreview();
  const { run, pending, error } = useAction(sendAnswer);
  const [refused, setRefused] = useState<string | null>(null);
  const codes = new Map(preview.views.map(({ view, code }) => [view, code]));
  async function answer(next: "keep" | "discard") {
    const result = await run({ slug, chatId, changeId, answer: next });
    if (!result.ok) return;
    const change = result.data.messages.find((message) => message.change?.id === changeId)?.change;
    if (change?.state === "failed") setRefused(change.problem);
    else await leave(changeId);
    show({ chatId, turn: state.turn + 1 });
  }
  return (
    <>
      <PageActions>
        <Button type="button" variant="secondary" size="compact" disabled={pending} onClick={() => void answer("discard")}>
          Discard
        </Button>
        <Button type="button" size="compact" disabled={pending} aria-busy={pending || undefined} onClick={() => void answer("keep")}>
          Keep
        </Button>
      </PageActions>
      {error ? <FormNotice title="The change was not answered" error={error} /> : null}
      {refused ? <FormNotice title="The change was not made" error={{ status: 422, code: "validation_failed", message: refused }} text={refused} /> : null}
      <AppPage view={preview.page} app={preview.app ?? ""} preview={{ codes, chatId }} />
    </>
  );
}
