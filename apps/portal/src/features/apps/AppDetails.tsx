import { useState } from "react";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { changeText, type Schemas } from "@flowfokus/api";
import { DetailHero, DetailLayout, HeroTile } from "@/components/parts/DetailLayout";
import { TagChip } from "@/components/parts/marks";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormNotice } from "../../components/FormNotice";
import { PageActions } from "../../components/PageActions";
import { useToast } from "../../components/Toast";
import { Kbd } from "../../components/ui";
import { applyApp, archiveApp, discardAppDraft, restoreApp } from "../../lib/app.functions";
import { formatWhen } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { siteUrl, useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { useShortcut } from "../../lib/shortcuts";
import { useAssistantPanel } from "../assistant/panel";
import { Empty, Section } from "../members/Section";
import { AppCode } from "./AppCode";
import { AppBusiness, AppOutline } from "./AppOutline";
import { AppRuns } from "./AppRuns";
import { APP_ICON, appErrorText, appState } from "./facts";

type Detail = Schemas["AppDetail"];
type Version = Schemas["AppVersion"];
type Step = { say: string; run: () => Promise<Result<Detail>> };

const icon = { "aria-hidden": true, focusable: false } as const;
const runStep = (step: Step) => step.run();
const VERSION_STATE: Record<Schemas["AppVersionStatus"], string> = { draft: "Draft", live: "Live", past: "Past", discarded: "Discarded" };

export function AppDetails({ detail, runs }: { detail: Detail; runs: Result<Schemas["AppRun"][]> | null }) {
  const { app, draft, live, versions } = detail;
  const { slug } = useOrganization();
  const assistant = useAssistantPanel();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const act = useAction(runStep);
  const [asking, setAsking] = useState<"archive" | "discard" | null>(null);
  const target = { slug, id: app.id, revision: app.revision };
  const archived = app.archived_at !== null;
  const canArchive = live !== null && !archived;
  const canEdit = !archived;
  useShortcut("e", () => void navigate({ to: "/$org/apps/$appId/draft/edit", params: { org: slug, appId: app.id } }), {
    enabled: canEdit && asking === null,
  });

  async function change(step: Step, leave = false) {
    const result = await act.run(step);
    setAsking(null);
    if (!result.ok) return;
    toast.show({ tone: "success", title: `${step.say} · ${app.name}` });
    if (leave) await navigate({ to: "/$org/apps", params: { org: slug }, replace: true });
    await router.invalidate();
  }
  const shown = draft ?? live;
  const history = versions.filter(({ status }) => status !== "draft");

  return (
    <DetailLayout record="app">
      <DetailHero tile={<HeroTile icon={APP_ICON[app.icon]} />} title={app.name}>
        <TagChip tone={archived ? "neutral" : live ? "good" : "warning"}>{appState(app)}</TagChip>
      </DetailHero>
      <PageActions>
        {draft ? (
          <Button
            type="button"
            size="compact"
            disabled={act.pending}
            onClick={() => void change({ say: "App is live", run: () => applyApp({ data: target }) })}
          >
            Apply draft
          </Button>
        ) : null}
        {canEdit ? (
          <Link
            to="/$org/apps/$appId/draft/edit"
            params={{ org: slug, appId: app.id }}
            className={buttonVariants({ variant: "secondary", size: "compact" })}
            aria-keyshortcuts="E"
          >
            Edit
            <Kbd>E</Kbd>
          </Link>
        ) : null}
        {draft || canArchive ? (
          <DropdownMenu>
            <DropdownMenuTrigger className={buttonVariants({ variant: "ghost", size: "icon-compact" })} aria-label="More actions" disabled={act.pending}>
              <Icon name="more" {...icon} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="sale-menu">
              {canEdit && assistant.allowed ? (
                <DropdownMenuItem onClick={() => assistant.show({ open: true, chatId: null, app: { id: app.id, name: app.name } })}>
                  <Icon name="send" {...icon} />
                  Ask the assistant
                </DropdownMenuItem>
              ) : null}
              {draft ? (
                <DropdownMenuItem className="menu__item--critical" onClick={() => setAsking("discard")}>
                  <Icon name="close" {...icon} />
                  Discard draft…
                </DropdownMenuItem>
              ) : null}
              {canArchive ? (
                <DropdownMenuItem className="menu__item--critical" onClick={() => setAsking("archive")}>
                  <Icon name="visibility" {...icon} />
                  Archive app…
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </PageActions>
      {act.error ? <FormNotice title="Nothing changed" error={act.error} text={appErrorText(act.error.details)} /> : null}
      {draft ? <DraftSection detail={detail} draft={draft} /> : null}
      {shown ? <AppBusiness appId={app.id} manifest={shown} editable={canEdit} /> : null}
      <AppOutline appId={app.id} objects={shown?.objects ?? []} editable={canEdit} />
      {shown ? <AppCode manifest={shown} /> : null}
      {live?.site_pages?.length && !archived ? <SiteSection appSlug={app.slug} pages={live.site_pages} /> : null}
      {history.length ? (
        <Section id="app-versions" title="Versions">
          <ul className="settings-rows">
            {history.map((version) => (
              <VersionRow
                key={version.number}
                version={version}
                disabled={act.pending}
                onRestore={() =>
                  void change({
                    say: `Version ${version.number} restored`,
                    run: () => restoreApp({ data: { ...target, version: version.number } }),
                  })
                }
              />
            ))}
          </ul>
        </Section>
      ) : null}
      {runs ? <AppRuns runs={runs} /> : null}
      <ConfirmDialog
        open={asking !== null}
        tone="critical"
        title={asking === "archive" ? `Archive ${app.name}?` : `Discard the draft of ${app.name}?`}
        confirmLabel={asking === "archive" ? "Archive" : "Discard"}
        pendingLabel={asking === "archive" ? "Archiving…" : "Discarding…"}
        pending={act.pending}
        onConfirm={() =>
          void (asking === "archive"
            ? change({ say: "App archived", run: () => archiveApp({ data: target }) })
            : change({ say: "Draft discarded", run: () => discardAppDraft({ data: target }) }, live === null))
        }
        onCancel={() => setAsking(null)}
      />
    </DetailLayout>
  );
}

function DraftSection({ detail, draft }: { detail: Detail; draft: Schemas["AppManifest"] }) {
  const { slug } = useOrganization();
  return (
    <Section id="app-draft" title="Draft">
      {detail.changes.length ? (
        <ul className="app-changes">
          {detail.changes.map((item, index) => (
            <li key={index} data-action={item.action}>{changeText(item)}</li>
          ))}
        </ul>
      ) : (
        <Empty>No changes.</Empty>
      )}
      <div className="page-actions">
        {draft.pages.map((page) => (
          <Link
            key={page.slug}
            to="/$org/apps/$appSlug/$pageSlug"
            params={{ org: slug, appSlug: detail.app.slug, pageSlug: page.slug }}
            search={{ draft: true }}
            className={buttonVariants({ variant: "secondary", size: "compact" })}
          >
            {draft.pages.length > 1 ? `Preview ${page.title}` : "Preview"}
          </Link>
        ))}
      </div>
    </Section>
  );
}

function SiteSection({ appSlug, pages }: { appSlug: string; pages: Schemas["AppSitePage"][] }) {
  const organization = useOrganization();
  const open = (page: string) =>
    window.open(siteUrl(organization.slug, `/pages/${appSlug}/${page}`, window.location.hostname), "_blank", "noopener");
  return (
    <Section id="app-site" title="Public site">
      <ul className="settings-rows">
        {pages.map(({ slug, title }) => (
          <li key={slug} className="app-version">
            <span className="settings-row-text">
              <span className="settings-row-text__name">{title}</span>
            </span>
            {organization.published ? (
              <Button type="button" variant="ghost" size="compact" aria-label={`View ${title} on site`} onClick={() => void open(slug)}>
                View on site
              </Button>
            ) : (
              <span className="settings-row-text__sub">Site is hidden</span>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function VersionRow({ version, disabled, onRestore }: { version: Version; disabled: boolean; onRestore: () => void }) {
  const { timezone } = useOrganization();
  const live = version.status === "live";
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
