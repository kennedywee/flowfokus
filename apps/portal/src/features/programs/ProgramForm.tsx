import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Icon } from "@/components/ui/icon";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormNotice } from "../../components/FormNotice";
import { PageActions } from "../../components/PageActions";
import { useToast } from "../../components/Toast";
import { Kbd } from "../../components/ui";
import { useAction } from "../../lib/hooks";
import { useCan, useDeskLocation, useOrganization } from "../../lib/organization";
import { useModKeyLabel, useShortcut } from "../../lib/shortcuts";
import { useWide } from "../../lib/use-wide";
import { updateProgram } from "../../lib/staff.functions";
import { DetailHero, DetailLayout, HeroTile, PanelAddGroup } from "@/components/parts/DetailLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MultiSelect, Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  VISIBILITY_OPTIONS,
  checkDraft,
  draftChanged,
  draftFields,
  hostOptions,
  lengthChoices,
  lengthText,
  serverField,
  type DraftErrors,
  type ProgramDraft,
} from "./facts";
import { Section } from "../members/Section";
import { KIND_ICON } from "./kinds";
import { onlySettingsChanged } from "../settings/sections";
import { useSettings } from "../settings/SettingsDialog";

const sendEdit = (input: Parameters<typeof updateProgram>[0]["data"]) => updateProgram({ data: input });

const icon = { "aria-hidden": true, focusable: false } as const;
const FORM_ID = "program-form";

function focusField(id: string) {
  const field = document.getElementById(id);
  field?.scrollIntoView({ block: "center" });
  field?.focus();
}

export function ProgramForm({ program, staff }: { program: Schemas["ProgramDetail"]; staff: readonly Schemas["ProgramHost"][] }) {
  const can = useCan();
  if (!can("programs:manage")) {
    return (
      <FormFrame program={program}>
        <div className="list-state" role="status">
          <p className="list-state__title">Your role cannot change programs.</p>
        </div>
      </FormFrame>
    );
  }
  return <Form program={program} staff={staff} />;
}

function FormFrame({
  program,
  panel,
  actions,
  children,
}: {
  program: Schemas["ProgramDetail"];
  panel?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const wide = useWide();
  return (
    <DetailLayout record="program" className="program-form" panel={wide ? panel : undefined}>
      <DetailHero tile={<HeroTile icon={KIND_ICON[program.kind]} />} title={`Edit ${program.name}`} />
      {!wide && panel ? (
        <aside className="detail__panel" aria-label="Location, visibility, and note">
          {panel}
        </aside>
      ) : null}
      {children}
      {actions ? <PageActions>{actions}</PageActions> : null}
    </DetailLayout>
  );
}

function Form({ program, staff }: { program: Schemas["ProgramDetail"]; staff: readonly Schemas["ProgramHost"][] }) {
  const organization = useOrganization();
  const settings = useSettings();
  const desk = useDeskLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const modKey = useModKeyLabel();
  const action = useAction(sendEdit);
  const pending = action.pending;
  const form = useRef<HTMLFormElement>(null);
  const saved = useRef(false);

  const [start, setStart] = useState<ProgramDraft>(() => ({
    name: program.name,
    kind: program.kind,
    locationId: program.location_id || (desk?.id ?? organization.locations[0]?.id ?? ""),
    hostIds: program.hosts.map((host) => host.id),
    duration: String(program.duration_minutes),
    capacity: String(program.capacity),
    description: program.description ?? "",
    published: program.published,
  }));
  const [draft, setDraft] = useState<ProgramDraft>(start);
  const [noteOpen, setNoteOpen] = useState(start.description !== "");
  const [local, setLocal] = useState<DraftErrors>({});

  const set = <K extends keyof ProgramDraft>(key: K, value: ProgramDraft[K]) => setDraft((current) => ({ ...current, [key]: value }));

  const firstLocation = organization.locations[0]?.id;
  if (firstLocation && start.locationId === "") {
    setStart((current) => ({ ...current, locationId: firstLocation }));
    setDraft((current) => (current.locationId === "" ? { ...current, locationId: firstLocation } : current));
  }

  const dirty = draftChanged(draft, start);
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && !saved.current && !onlySettingsChanged(current, next),
    enableBeforeUnload: () => dirty && !saved.current,
    withResolver: true,
  });
  useShortcut("Enter", () => form.current?.requestSubmit(), { mod: true, enabled: !pending && blocker.status !== "blocked" });

  const server = action.error?.code === "validation_failed" ? action.error.details : undefined;
  const errors = {
    name: local.name ?? serverField(server?.name, "Name"),
    location: local.location ?? serverField(server?.location_id, "Location"),
    duration: local.duration ?? serverField(server?.duration_minutes, "Length"),
    capacity: local.capacity ?? serverField(server?.capacity, "Spots"),
    host: serverField(server?.host_ids, "Hosts"),
    description: serverField(server?.description, "Note"),
    visibility: serverField(server?.published, "Visibility"),
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const found = checkDraft(draft);
    setLocal(found);
    const order = ["name", "capacity", "duration", "location"] as const;
    const firstError = order.find((key) => found[key]);
    if (firstError) {
      focusField(`program-${firstError}`);
      return;
    }

    const result = await action.run({ slug: organization.slug, id: program.id, ...draftFields(draft) });
    if (!result.ok) return;
    saved.current = true;
    toast.show({ tone: "success", title: "Program saved" });
    void navigate({ to: "/$org/programs/$programId", params: { org: organization.slug, programId: program.id }, replace: true });
  }

  const lengths = lengthChoices(Number(draft.duration));
  const failed = action.error && action.error.code !== "validation_failed" ? action.error : null;
  const anyFieldError = Object.values(errors).some(Boolean);

  const panel = (
    <>
      <div className="panel-group">
        <FieldBox id="program-location" label="Location" error={errors.location}>
          <span className="program-select">
            <Icon name="location" className="program-select__icon" {...icon} />
            <Select
              id="program-location"
              searchable
              searchLabel="Search locations"
              className="program-input program-select__control"
              value={draft.locationId}
              placeholder="No locations"
              options={organization.locations.map((location) => ({ value: location.id, label: location.name }))}
              onValueChange={(locationId) => set("locationId", locationId)}
              aria-invalid={errors.location ? true : undefined}
              aria-describedby={errors.location ? "program-location-error" : undefined}
            />
          </span>
          {organization.locations.length ? null : (
            <button type="button" className="program-form__link" onClick={() => settings.open("locations")}>
              Add a location
            </button>
          )}
        </FieldBox>
      </div>
      <div className="panel-group">
        <FieldBox id="program-visibility" label="Visibility" error={errors.visibility}>
          <span className="program-select">
            {draft.published ? <Icon name="gymSite" className="program-select__icon" {...icon} /> : <Icon name="visibility" className="program-select__icon" {...icon} />}
            <Select
              id="program-visibility"
              className="program-input program-select__control"
              value={draft.published ? "published" : "staff_only"}
              options={VISIBILITY_OPTIONS}
              onValueChange={(visibility) => set("published", visibility === "published")}
              aria-invalid={errors.visibility ? true : undefined}
              aria-describedby={errors.visibility ? "program-visibility-error" : undefined}
            />
          </span>
        </FieldBox>
      </div>
      {noteOpen ? (
        <div className="panel-group">
          <FieldBox id="program-note" label="Note" error={errors.description}>
            <Textarea
              id="program-note"
              className="program-input"
              rows={3}
              maxLength={2000}
              value={draft.description}
              onChange={(event) => set("description", event.target.value)}
              aria-invalid={errors.description ? true : undefined}
              aria-describedby={errors.description ? "program-note-error" : undefined}
            />
          </FieldBox>
        </div>
      ) : (
        <PanelAddGroup
          title="Note"
          addLabel="Add a note"
          onAdd={() => {
            setNoteOpen(true);
            requestAnimationFrame(() => document.getElementById("program-note")?.focus());
          }}
        >
          <p className="program-form__no-note">No note</p>
        </PanelAddGroup>
      )}
    </>
  );

  return (
    <FormFrame
      program={program}
      panel={panel}
      actions={
        <Button
          type="submit"
          form={FORM_ID}
          size="compact"
          className="program-form__submit"
          disabled={pending}
          aria-busy={pending || undefined}
          aria-keyshortcuts="Meta+Enter Control+Enter"
        >
          {pending ? (
            <>
              <span className="spinner" aria-hidden="true" />
              Saving…
            </>
          ) : (
            <>
              Save changes
              <Kbd>{modKey}↵</Kbd>
            </>
          )}
        </Button>
      }
    >
      <form id={FORM_ID} ref={form} className="program-form__form" onSubmit={onSubmit} noValidate>
        {failed ? (
          <FormNotice title="The changes were not saved" error={failed} after="Your details are kept." />
        ) : anyFieldError ? (
          <p className="visually-hidden" role="alert">
            The changes were not saved. Fix the marked fields.
          </p>
        ) : null}

        <Section id="program-details" title="Details">
          <div className="program-form__fields">
            <FieldBox id="program-name" label="Name" error={errors.name} wide>
              <Input
                id="program-name"
                className="program-input"
                autoFocus
                autoComplete="off"
                maxLength={200}
                value={draft.name}
                onChange={(event) => set("name", event.target.value)}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? "program-name-error" : undefined}
              />
            </FieldBox>

            <div className="program-form__row">
              <HostField
                hosts={hostOptions(staff, program.hosts)}
                values={draft.hostIds}
                onChange={(hostIds) => set("hostIds", hostIds)}
                error={errors.host}
              />
              <FieldBox id="program-duration" label="Length" error={errors.duration}>
                <Select
                  id="program-duration"
                  className="program-input"
                  value={draft.duration}
                  options={lengths.map((minutes) => ({ value: String(minutes), label: lengthText(minutes) }))}
                  onValueChange={(duration) => set("duration", duration)}
                  aria-invalid={errors.duration ? true : undefined}
                  aria-describedby={errors.duration ? "program-duration-error" : undefined}
                />
              </FieldBox>
              <FieldBox id="program-capacity" label="Spots" error={errors.capacity}>
                <span className="program-input program-input--suffix" data-invalid={errors.capacity ? true : undefined}>
                  <input
                    id="program-capacity"
                    className="program-input__bare"
                    inputMode="numeric"
                    autoComplete="off"
                    value={draft.capacity}
                    onChange={(event) => set("capacity", event.target.value)}
                    aria-invalid={errors.capacity ? true : undefined}
                    aria-describedby={errors.capacity ? "program-capacity-error program-capacity-unit" : "program-capacity-unit"}
                  />
                  <span id="program-capacity-unit" className="program-input__unit">
                    per session
                  </span>
                </span>
              </FieldBox>
            </div>
          </div>
        </Section>

      </form>

      <ConfirmDialog
        open={blocker.status === "blocked"}
        tone="critical"
        title="Discard these changes?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </FormFrame>
  );
}

export function HostField({
  hosts,
  values,
  onChange,
  error,
}: {
  hosts: readonly Schemas["ProgramHost"][];
  values: readonly string[];
  onChange: (values: string[]) => void;
  error?: string;
}) {
  return (
    <FieldBox id="program-host" label="Hosts" optional error={error}>
      <MultiSelect
        id="program-host"
        className="program-input"
        placeholder={hosts.length ? "No host" : "No staff to choose"}
        searchLabel="Search staff"
        values={values}
        options={hosts.map((host) => ({ value: host.id, label: host.name }))}
        onValuesChange={(next) => onChange(hosts.filter((host) => next.includes(host.id)).map((host) => host.id).sort((a, b) => order(values, a) - order(values, b)))}
        disabled={hosts.length === 0}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "program-host-error" : undefined}
      />
    </FieldBox>
  );
}

function order(values: readonly string[], id: string): number {
  const index = values.indexOf(id);
  return index === -1 ? values.length : index;
}

export function FieldBox({
  id,
  label,
  optional = false,
  error,
  wide = false,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  error?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="program-field" data-wide={wide || undefined}>
      <label className="program-field__label" htmlFor={id}>
        {label}
        {optional ? <span className="program-field__optional"> Optional</span> : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="program-field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
