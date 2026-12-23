import { useCallback, useState } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { TagChip } from "@/components/parts/marks";
import { Button, buttonVariants } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { applyApp, archiveApp, discardAppDraft, getApp, restoreApp } from "../../lib/app.functions";
import { failureMessage, formatWhen } from "../../lib/format";
import { useAction, useLoaded } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { SettingsPage, SettingsSection } from "../settings/SettingsPage";
import { AppEditor } from "./AppEditor";
import { AppRuns } from "./AppRuns";
import { appErrorText, changeText } from "./facts";

type Detail = Schemas["AppDetail"];
type Version = Schemas["AppVersion"];
type Step = { say: string; run: () => Promise<Result<Detail>> };

const runStep = (step: Step) => step.run();
const VERSION_STATE: Record<Schemas["AppVersionStatus"], string> = { draft: "Draft", live: "Live", past: "Past", discarded: "Discarded" };

export function AppDetails({ id, onBack }: { id: string; onBack: () => void }) {
  const { slug } = useOrganization();
  const load = useCallback(() => getApp({ data: { slug, id } }), [slug, id]);
  const { data, reload, loaderRef } = useLoaded(load);
  const back = { label: "Apps", onClick: onBack };
  if (data?.ok) return <Loaded key={data.data.app.revision} detail={data.data} back={back} reload={reload} />;
  return (
    <SettingsPage title="App" back={back} containerRef={loaderRef}>
      {data ? (
        <p className="settings-empty" role="alert">
          The app did not load. {failureMessage(data.error)}
        </p>
      ) : (
        <p className="settings-empty" role="status">Loading app…</p>
      )}
    </SettingsPage>
  );
}

function Loaded({ detail, back, reload }: { detail: Detail; back: { label: string; onClick: () => void }; reload: () => Promise<void> }) {
  const { app, draft, live, changes, versions } = detail;
  const { slug } = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const act = useAction(runStep);
  const can = useCan();
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState<"archive" | "discard" | null>(null);
  const target = { slug, id: app.id, revision: app.revision };
  const archived = app.archived_at !== null;

  async function change(step: Step, leave = false) {
    const result = await act.run(step);
    if (!result.ok) {
      setAsking(null);
      return;
    }
    toast.show({ tone: "success", title: `${step.say} · ${app.name}` });
    await router.invalidate();
    if (leave) back.onClick();
    else await reload();
  }
  const restore = ({ number }: Version) =>
    void change({ say: `Version ${number} restored`, run: () => restoreApp({ data: { ...target, version: number } }) });
  const history = versions.filter(({ status }) => status !== "draft");

  return (
    <SettingsPage
      title={app.name}
      back={back}
      action={
        archived ? <TagChip>Archived</TagChip> : (
          <Button type="button" variant="secondary" size="compact" disabled={act.pending} onClick={() => setEditing(true)}>
            <Icon name="edit" aria-hidden="true" focusable="false" />
            Edit app
          </Button>
        )
      }
    >
      {act.error ? <FormNotice title="Nothing changed" error={act.error} text={appErrorText(act.error.details)} /> : null}
      {draft ? (
        <section className="settings-section" aria-labelledby="app-draft">
          <h3 className="settings-section__title" id="app-draft">Draft</h3>
          {changes.length ? (
            <ul className="app-changes">
              {changes.map((item, index) => (
                <li key={index} data-action={item.action}>{changeText(item)}</li>
              ))}
            </ul>
          ) : (
            <p className="settings-empty">No changes.</p>
          )}
          <div className="settings-page__actions">
            <Button type="button" size="compact" disabled={act.pending} onClick={() => void change({ say: "App is live", run: () => applyApp({ data: target }) })}>
              Apply draft
            </Button>
            {draft.pages.map((page) => (
              <Link
                key={page.slug}
                to="/$org/apps/$appSlug/$pageSlug"
                params={{ org: slug, appSlug: app.slug, pageSlug: page.slug }}
                search={{ draft: true }}
                className={buttonVariants({ variant: "secondary", size: "compact" })}
              >
                {draft.pages.length > 1 ? `Preview ${page.title}` : "Preview"}
              </Link>
            ))}
            <Button type="button" variant="ghost" size="compact" disabled={act.pending} onClick={() => setAsking("discard")}>
              Discard…
            </Button>
          </div>
        </section>
      ) : null}
      {history.length ? (
        <SettingsSection title="Versions">
          <ul className="settings-rows">
            {history.map((version) => (
              <VersionRow
                key={version.number}
                version={version}
                live={version.status === "live"}
                disabled={act.pending}
                onRestore={() => restore(version)}
              />
            ))}
          </ul>
        </SettingsSection>
      ) : null}
      {can("members:read") ? <AppRuns id={app.id} /> : null}
      {live && !archived ? (
        <div>
          <Button type="button" variant="ghost" size="compact" disabled={act.pending} onClick={() => setAsking("archive")}>
            <Icon name="visibility" aria-hidden="true" focusable="false" />
            Archive app…
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={asking !== null}
        tone="critical"
        title={asking === "archive" ? `Archive ${app.name}?` : `Discard the draft of ${app.name}?`}
        confirmLabel={asking === "archive" ? "Archive" : "Discard"}
        pendingLabel={asking === "archive" ? "Archiving…" : "Discarding…"}
        pending={act.pending}
        onConfirm={() =>
          void (asking === "archive"
            ? change({ say: "App archived", run: () => archiveApp({ data: target }) }, true)
            : change({ say: "Draft discarded", run: () => discardAppDraft({ data: target }) }, live === null))
        }
        onCancel={() => setAsking(null)}
      >
        {null}
      </ConfirmDialog>
      {editing ? (
        <AppEditor
          detail={detail}
          onClose={() => setEditing(false)}
          onSaved={() => void Promise.all([reload(), router.invalidate()])}
        />
      ) : null}
    </SettingsPage>
  );
}

function VersionRow({ version, live, disabled, onRestore }: { version: Version; live: boolean; disabled: boolean; onRestore: () => void }) {
  const { timezone } = useOrganization();
  const facts = [
    live ? VERSION_STATE.live : null,
    version.applied_at ? formatWhen(version.applied_at, timezone) : null,
    version.applied_by_name,
    version.source === "agent" ? "Drafted by the assistant" : null,
    version.restored_from ? `Copy of version ${version.restored_from}` : null,
  ];
  return (
    <li className="app-version">
      <span className="settings-row-text">
        <span className="settings-row-text__name">Version {version.number}</span>
        <span className="settings-row-text__sub">{facts.filter(Boolean).join(" · ")}</span>
      </span>
      {live ? null : (
        <Button
          type="button"
          variant="ghost"
          size="compact"
          aria-label={`Restore version ${version.number}`}
          disabled={disabled}
          onClick={onRestore}
        >
          Restore
        </Button>
      )}
    </li>
  );
}
