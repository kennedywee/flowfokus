import { type ReactNode, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { FailureNotice } from "../../components/ui";
import { useOrganization } from "../../lib/organization";
import type { Failure, Result } from "../../lib/result";
import { namedPages, startItem } from "../../lib/sidebar";
import { NavLink } from "../../components/NavLink";
import { APP_ICON, appErrorText } from "../apps/facts";
import { Composer } from "../assistant/Composer";
import { useAssistantPanel } from "../assistant/panel";
import { useStartChat } from "../assistant/useStartChat";
import { useSettings } from "../settings/SettingsDialog";
import { CustomizeButton } from "./Customize";
import { useShape } from "./shape";
import { businesses, NEEDS, pagesOf, suggestionsFor } from "./start";

const icon = { "aria-hidden": true, focusable: false } as const;

interface StartData {
  blueprints: Result<Schemas["AppBlueprint"][]>;
  assistant: boolean;
}

export function StartPage({ blueprints, assistant, kind, again }: StartData & { kind?: string; again: boolean }) {
  const { shape } = useOrganization();
  if (!shape) {
    return (
      <div className="list-state" role="status">
        <p className="list-state__title">Your role cannot set up the business.</p>
      </div>
    );
  }
  return shape.empty || again ? <Choose blueprints={blueprints} assistant={assistant} /> : <SetUp assistant={assistant} kind={kind} />;
}

function Choose({ blueprints, assistant }: StartData) {
  const { slug, actor, shape } = useOrganization();
  const { start, undo } = useShape();
  const navigate = useNavigate();
  const toast = useToast();
  const [choosing, setChoosing] = useState<string | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  const isFirst = shape?.empty === true;

  async function choose(blueprint: string | null, name: string) {
    setChoosing(blueprint ?? "");
    setError(null);
    const result = await start(blueprint);
    setChoosing(null);
    if (!result.ok) return setError(result.error);
    if (!isFirst) toast.show({ tone: "success", title: name, action: { label: "Undo", onClick: () => void undo() } });
    await navigate({ to: "/$org/start", params: { org: slug }, search: blueprint ? { kind: blueprint } : {}, replace: true });
  }

  return (
    <div className="shape-start">
      <h1>What do you run, {actor.name.split(" ")[0]}?</h1>
      {assistant ? <Ask placeholder="A golf club with competitions and memberships" /> : null}
      {error ? <FormNotice title="Not started" error={error} text={appErrorText(error.details)} /> : null}
      {blueprints.ok ? null : <FailureNotice error={blueprints.error} title="The list did not load" />}
      <ul className="shape-start__kinds" aria-label="Start from" aria-busy={choosing !== null || undefined}>
        {businesses(blueprints.ok ? blueprints.data : []).map((blueprint) => (
          <li key={blueprint.key}>
            <button
              type="button"
              className="app-start"
              data-chosen={choosing === blueprint.key || undefined}
              disabled={choosing !== null}
              onClick={() => void choose(blueprint.key, blueprint.manifest.name)}
            >
              <Icon name={APP_ICON[blueprint.manifest.icon]} {...icon} />
              <span className="app-start__name">{blueprint.manifest.name}</span>
              <span className="app-start__text">{pagesOf(blueprint)}</span>
            </button>
          </li>
        ))}
        <li>
          <button type="button" className="app-start" data-chosen={choosing === "" || undefined} disabled={choosing !== null} onClick={() => void choose(null, "Something else")}>
            <Icon name="plus" {...icon} />
            <span className="app-start__name">Something else</span>
            <span className="app-start__text">Calendar, Members, Sales, Programs, Products</span>
          </button>
        </li>
      </ul>
    </div>
  );
}

function Ask({ placeholder, start, focus = true }: { placeholder: string; start?: string; focus?: boolean }) {
  const { show } = useAssistantPanel();
  const { send, pending, error } = useStartChat({ onStarted: () => show({ open: true }) });
  return (
    <>
      <Composer start={start} focus={focus} placeholder={placeholder} disabled={pending} onSend={send} />
      {error ? <FormNotice title="The chat did not start" error={error} /> : null}
    </>
  );
}

function SetUp({ assistant, kind }: { assistant: boolean; kind?: string }) {
  const organization = useOrganization();
  const { slug, name, shape } = organization;
  const settings = useSettings();
  const [asked, setAsked] = useState({ text: "", turn: 0 });
  const missing = new Set<string>(shape?.missing);
  const labels = new Map(namedPages(organization).map(({ to, label }) => [to, label]));
  const first = startItem(organization);
  return (
    <div className="shape-start shape-setup" data-new={kind ? true : undefined}>
      <h1>Set up {name}</h1>
      <ul className="shape-setup__list">
        <li>
          <button type="button" className="shape-setup__row" data-done={!missing.has("locations") || undefined} onClick={() => settings.open("locations")}>
            <Need icon="location" label="Locations" done={!missing.has("locations")} />
          </button>
        </li>
        {NEEDS.map(({ need, icon: needIcon, list, add }) => {
          const done = !missing.has(need);
          return (
            <li key={need}>
              <Link to={done ? list : add} params={{ org: slug }} className="shape-setup__row" data-done={done || undefined}>
                <Need icon={needIcon} label={labels.get(list) ?? need} done={done} />
              </Link>
            </li>
          );
        })}
      </ul>
      {assistant ? (
        <div className="shape-setup__ask">
          <Ask key={asked.turn} start={asked.text} focus={asked.turn > 0} placeholder="What else do you need?" />
          <ul className="assistant-start__suggestions" aria-label="Suggestions">
            {suggestionsFor(kind).map((text) => (
              <li key={text}>
                <Button type="button" variant="secondary" size="compact" onClick={() => setAsked(({ turn }) => ({ text, turn: turn + 1 }))}>
                  {text}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="shape-setup__foot">
        <Link to="/$org/start" params={{ org: slug }} search={{ again: true }} className="button button--secondary button--compact">
          Choose again
        </Link>
        <CustomizeButton page />
        {first ? (
          <NavLink slug={slug} item={first} className="button button--compact">
            Open {first.label}
          </NavLink>
        ) : null}
      </div>
    </div>
  );
}

function Need({ icon: name, label, done }: { icon: IconName; label: string; done: boolean }): ReactNode {
  return (
    <>
      <Icon name={done ? "check" : name} {...icon} />
      <span className="shape-setup__name">{label}</span>
      <span className="shape-setup__state">{done ? "Done" : "Add"}</span>
      <Icon name="chevronRight" {...icon} />
    </>
  );
}
