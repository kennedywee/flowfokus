import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { DetailHero, DetailLayout } from "@/components/parts/DetailLayout";
import { Icon } from "@/components/ui/icon";
import { FormNotice } from "../../components/FormNotice";
import { FailureNotice } from "../../components/ui";
import { startApp } from "../../lib/app.functions";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { useAssistantPanel } from "../assistant/panel";
import { APP_ICON, appErrorText } from "./facts";

const icon = { "aria-hidden": true, focusable: false } as const;
const sendStart = (input: Parameters<typeof startApp>[0]["data"]) => startApp({ data: input });

export function NewApp({ blueprints }: { blueprints: Result<Schemas["AppBlueprint"][]> }) {
  const { slug } = useOrganization();
  const navigate = useNavigate();
  const router = useRouter();
  const start = useAction(sendStart);
  const assistant = useAssistantPanel();
  async function choose(blueprint: string) {
    const result = await start.run({ slug, blueprint });
    if (!result.ok) return;
    await navigate({ to: "/$org/apps/$appId", params: { org: slug, appId: result.data.app.id }, replace: true });
    await router.invalidate();
  }
  return (
    <DetailLayout record="app">
      <DetailHero title="New app" />
      {start.error ? <FormNotice title="The app was not started" error={start.error} text={appErrorText(start.error.details)} /> : null}
      {blueprints.ok ? null : <FailureNotice error={blueprints.error} title="The blueprints did not load" />}
      <ul className="app-starts" aria-label="Start from" aria-busy={start.pending || undefined}>
        {(blueprints.ok ? blueprints.data : []).map(({ key, description, manifest }) => (
          <li key={key}>
            <button type="button" className="app-start" disabled={start.pending} onClick={() => void choose(key)}>
              <Icon name={APP_ICON[manifest.icon]} {...icon} />
              <span className="app-start__name">{manifest.name}</span>
              <span className="app-start__text">{description}</span>
            </button>
          </li>
        ))}
        {assistant.allowed ? (
          <li>
            <button
              type="button"
              className="app-start"
              disabled={start.pending}
              onClick={() => assistant.show({ open: true, chatId: null, app: null })}
            >
              <Icon name="send" {...icon} />
              <span className="app-start__name">Ask the assistant</span>
            </button>
          </li>
        ) : null}
        <li>
          <Link to="/$org/apps/new" params={{ org: slug }} search={{ blank: true }} className="app-start" disabled={start.pending}>
            <Icon name="plus" {...icon} />
            <span className="app-start__name">Blank app</span>
          </Link>
        </li>
      </ul>
    </DetailLayout>
  );
}
