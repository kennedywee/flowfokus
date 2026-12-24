import { createFileRoute, notFound } from "@tanstack/react-router";
import { FailureNotice } from "../../../components/ui";
import { ChangePreview } from "../../../features/assistant/ChangePreview";
import { getAssistantPreview } from "../../../lib/assistant.functions";
import { isChatId } from "../../../lib/validate";

export const Route = createFileRoute("/$org/preview/$chatId/$changeId/$page")({
  beforeLoad: ({ params }) => {
    if (!isChatId(params.chatId)) throw notFound();
  },
  loader: ({ params: { org, ...params } }) => getAssistantPreview({ data: { slug: org, ...params } }),
  staticData: { crumb: () => "Preview" },
  component: PreviewRoute,
});

function PreviewRoute() {
  const preview = Route.useLoaderData();
  const { chatId, changeId, page } = Route.useParams();
  if (!preview.ok) {
    return (
      <div className="page">
        <FailureNotice error={preview.error} title="This preview did not load" />
      </div>
    );
  }
  return <ChangePreview key={`${changeId}/${page}`} preview={preview.data} chatId={chatId} changeId={changeId} />;
}
