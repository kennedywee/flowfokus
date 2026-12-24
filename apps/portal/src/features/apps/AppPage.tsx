import { type ReactNode, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { HeroStats } from "@/components/parts/DetailLayout";
import { ListHead } from "@/components/parts/ListHead";
import { TagChip } from "@/components/parts/marks";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { FormNotice } from "../../components/FormNotice";
import { PageActions } from "../../components/PageActions";
import { useToast } from "../../components/Toast";
import { applyApp } from "../../lib/app.functions";
import { useAction } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { useAssistantPanel } from "../assistant/panel";
import { EntryDialog } from "../objects/EntryDialog";
import { AppScreen } from "./AppScreen";
import { AppTable } from "./AppTable";
import { CustomView } from "../views/CustomView";
import { useRecordOpener } from "./useRecordOpener";
import { appErrorText } from "./facts";

type Table = Schemas["AppTable"];
const sendApply = (input: Parameters<typeof applyApp>[0]["data"]) => applyApp({ data: input });

export interface PreviewedCode {
  codes: ReadonlyMap<string, string>;
  chatId: string;
}

export function AppPage({ view, app, preview }: { view: Schemas["AppPageView"]; app: string; preview?: PreviewedCode }) {
  const stats = view.blocks.flatMap(({ metric }) => (metric ? [{ value: metric.value, label: metric.title }] : []));
  return (
    <div className="page app-page">
      <ListHead title={view.title}>
        {view.draft ? <TagChip tone="warning">{preview ? "Preview" : "Draft"}</TagChip> : null}
        {stats.length ? <HeroStats stats={stats} /> : null}
      </ListHead>
      {preview ? null : view.draft ? <ApplyDraft view={view} /> : <ChangeScreen view={view} app={app} />}
      {view.blocks.map(({ table, screen, view: own }, index) => {
        if (own) return <ViewBlock key={index} own={own} app={app} draft={view.draft} repeatsTitle={own.title === view.title} preview={preview} />;
        const shown = screen?.table ?? table;
        return shown ? (
          <EntriesBlock key={index} table={shown} draft={view.draft} repeatsTitle={shown.title === view.title}>
            {(uses) => (screen ? <AppScreen screen={screen} {...uses} /> : <AppTable table={shown} {...uses} />)}
          </EntriesBlock>
        ) : null;
      })}
    </div>
  );
}

function ChangeScreen({ view, app }: { view: Schemas["AppPageView"]; app: string }) {
  const { sidebar } = useOrganization();
  const { allowed, state, show } = useAssistantPanel();
  if (!allowed || state.asking === view.title) return null;
  const alone = sidebar?.app === app ? null : { id: view.app_id, name: view.app_name };
  return (
    <PageActions>
      <Button type="button" variant="secondary" size="compact" onClick={() => show({ open: true, chatId: null, app: alone, asking: view.title, part: null })}>
        Change screen
      </Button>
    </PageActions>
  );
}

function ViewBlock({ own, app, draft, repeatsTitle, preview }: { own: Schemas["AppShownView"]; app: string; draft: boolean; repeatsTitle: boolean; preview?: PreviewedCode }) {
  const router = useRouter();
  const openRecord = useRecordOpener(own.sources[0]?.table.record);
  return (
    <section className="app-block" aria-label={own.title}>
      {repeatsTitle ? null : (
        <div className="app-block__head">
          <h2>{own.title}</h2>
        </div>
      )}
      <CustomView view={own} app={app} draft={draft} preview={preview} onOpen={openRecord} onChanged={() => router.invalidate({ sync: true })} />
    </section>
  );
}

function ApplyDraft({ view }: { view: Schemas["AppPageView"] }) {
  const { slug } = useOrganization();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const apply = useAction(sendApply);
  const canRead = useCan()("members:read");
  async function submit() {
    const result = await apply.run({ slug, id: view.app_id, revision: view.app_revision });
    if (!result.ok) return;
    toast.show({ tone: "success", title: `App is live · ${view.app_name}` });
    await navigate(
      canRead
        ? { to: ".", search: {}, replace: true }
        : { to: "/$org/apps/$appId", params: { org: slug, appId: view.app_id }, replace: true },
    );
    await router.invalidate();
  }
  return (
    <>
      <PageActions>
        <Button type="button" size="compact" disabled={apply.pending} aria-busy={apply.pending || undefined} onClick={() => void submit()}>
          Apply draft
        </Button>
      </PageActions>
      {apply.error ? <FormNotice title="The draft was not applied" error={apply.error} text={appErrorText(apply.error.details)} /> : null}
    </>
  );
}

interface EntryUses {
  onOpen: ((entry: Schemas["ObjectEntry"]) => void) | undefined;
  onChanged: () => Promise<void>;
}

interface EntriesBlockProps {
  table: Table;
  draft: boolean;
  repeatsTitle: boolean;
  children: (uses: EntryUses) => ReactNode;
}

function EntriesBlock({ table, draft, repeatsTitle, children }: EntriesBlockProps) {
  const router = useRouter();
  const canWrite = useCan()("members:create");
  const openRecord = useRecordOpener(table.record);
  const [editing, setEditing] = useState<Schemas["ObjectEntry"] | "new" | null>(null);
  const object = table.object_id && !draft ? { id: table.object_id, name: table.object_name, fields: table.fields } : null;
  const canAdd = object !== null && canWrite;
  return (
    <section className="app-block" aria-label={table.title}>
      <div className={repeatsTitle && !canAdd ? "visually-hidden" : "app-block__head"}>
        <h2 className={repeatsTitle ? "visually-hidden" : undefined}>{table.title}</h2>
        {canAdd ? (
          <Button type="button" variant="secondary" size="compact" aria-label={`Add ${table.object_name}`} onClick={() => setEditing("new")}>
            <Icon name="plus" aria-hidden="true" focusable="false" />
            Add
          </Button>
        ) : null}
      </div>
      {children({ onOpen: openRecord ?? (object ? setEditing : undefined), onChanged: () => router.invalidate({ sync: true }) })}
      {table.left_out ? <p className="app-block__more">{table.left_out} more not shown</p> : null}
      {object && editing ? (
        <EntryDialog
          object={object}
          entry={editing === "new" ? undefined : editing}
          editable={canWrite}
          onClose={() => setEditing(null)}
          onSaved={() => router.invalidate({ sync: true })}
        />
      ) : null}
    </section>
  );
}
