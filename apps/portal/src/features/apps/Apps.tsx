import { useCallback, useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Icon, type IconName } from "@/components/ui/icon";
import { FormNotice } from "../../components/FormNotice";
import { listAppBlueprints, listApps, startApp } from "../../lib/app.functions";
import { failureMessage } from "../../lib/format";
import { useAction, useLoaded } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { LockLine, SettingsPage, SettingsPageAction } from "../settings/SettingsPage";
import { AppDetails } from "./AppDetails";
import { AppEditor } from "./AppEditor";
import { APP_ICON, appErrorText, appState } from "./facts";

const icon = { "aria-hidden": true, focusable: false } as const;
const sendStart = (input: Parameters<typeof startApp>[0]["data"]) => startApp({ data: input });

export function Apps() {
  return useCan()("settings:manage") ? (
    <AppList />
  ) : (
    <SettingsPage title="Apps">
      <LockLine>Your role cannot change apps.</LockLine>
    </SettingsPage>
  );
}

function AppList() {
  const { slug } = useOrganization();
  const load = useCallback(() => listApps({ data: { slug } }), [slug]);
  const { data, reload, loaderRef } = useLoaded(load);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<"choose" | "blank" | null>(null);
  const apps = data?.ok ? data.data : null;

  if (open) {
    return (
      <AppDetails
        key={open}
        id={open}
        onBack={() => {
          setOpen(null);
          void reload();
        }}
      />
    );
  }
  const started = (detail: Schemas["AppDetail"]) => {
    setAdding(null);
    setOpen(detail.app.id);
  };
  return (
    <SettingsPage
      title="Apps"
      containerRef={loaderRef}
      action={apps ? <SettingsPageAction onClick={() => setAdding("choose")}>New app</SettingsPageAction> : null}
    >
      {data === null ? <p className="settings-empty" role="status">Loading apps…</p> : null}
      {data && !data.ok ? (
        <p className="settings-empty" role="alert">
          The apps did not load. {failureMessage(data.error)}
        </p>
      ) : null}
      {apps && apps.length === 0 ? <p className="settings-empty">No apps yet.</p> : null}
      {apps && apps.length > 0 ? (
        <section className="settings-list" aria-label="Apps">
          <ul className="settings-rows">
            {apps.map((app) => (
              <li key={app.id}>
                <Row icon={APP_ICON[app.icon]} name={app.name} detail={appState(app)} onOpen={() => setOpen(app.id)} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {adding === "choose" ? (
        <StartDialog onClose={() => setAdding(null)} onBlank={() => setAdding("blank")} onStarted={started} />
      ) : null}
      {adding === "blank" ? <AppEditor onClose={() => setAdding(null)} onSaved={started} /> : null}
    </SettingsPage>
  );
}

function StartDialog({
  onClose,
  onBlank,
  onStarted,
}: {
  onClose: () => void;
  onBlank: () => void;
  onStarted: (detail: Schemas["AppDetail"]) => void;
}) {
  const { slug } = useOrganization();
  const load = useCallback(() => listAppBlueprints({ data: { slug } }), [slug]);
  const { data, loaderRef } = useLoaded(load);
  const start = useAction(sendStart);
  async function choose(blueprint: string) {
    const result = await start.run({ slug, blueprint });
    if (result.ok) onStarted(result.data);
  }
  return (
    <Dialog open onOpenChange={(next) => !next && !start.pending && onClose()}>
      <DialogContent className="sale-dialog settings-form-dialog" aria-describedby={undefined}>
        <div ref={loaderRef}>
          <div className="sale-dialog__head">
            <DialogTitle className="sale-dialog__title">New app</DialogTitle>
            <button type="button" className="sale-dialog__close" onClick={onClose} disabled={start.pending}>
              <Icon name="close" {...icon} />
              <span className="visually-hidden">Close</span>
            </button>
          </div>
          <div className="sale-dialog__body">
            <ul className="settings-rows app-start" aria-busy={start.pending || undefined}>
              {data?.ok
                ? data.data.map(({ key, description, manifest }) => (
                    <li key={key}>
                      <Row
                        icon={APP_ICON[manifest.icon]}
                        name={manifest.name}
                        detail={description}
                        disabled={start.pending}
                        onOpen={() => void choose(key)}
                      />
                    </li>
                  ))
                : null}
              <li>
                <Row icon="plus" name="Blank app" detail="" disabled={start.pending} onOpen={onBlank} />
              </li>
            </ul>
            {data && !data.ok ? <FormNotice title="The blueprints did not load" error={data.error} /> : null}
            {start.error ? (
              <FormNotice title="The app was not started" error={start.error} text={appErrorText(start.error.details)} />
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Row({
  icon: name,
  name: title,
  detail,
  disabled = false,
  onOpen,
}: {
  icon: IconName;
  name: string;
  detail: string;
  disabled?: boolean;
  onOpen: () => void;
}) {
  return (
    <button type="button" className="settings-row-item settings-locations__grid" disabled={disabled} onClick={onOpen}>
      <Icon name={name} className="settings-locations__pin" {...icon} />
      <span className="settings-row-text">
        <span className="settings-row-text__name">{title}</span>
        {detail ? <span className="settings-row-text__sub">{detail}</span> : null}
      </span>
      <Icon name="chevronRight" className="settings-rows__chevron" {...icon} />
    </button>
  );
}
