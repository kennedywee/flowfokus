import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { Kbd, PageHead } from "../../components/ui";
import { PROGRAM_KIND_LABEL, currencyDigits, parseAmountToMinor } from "../../lib/format";
import { MoneyInput } from "@/components/ui/money-input";
import { useAction, useIdempotencyKey } from "../../lib/hooks";
import { useCan, useDeskLocation, useOrganization } from "../../lib/organization";
import type { Failure } from "../../lib/result";
import { useModKeyLabel, useShortcut } from "../../lib/shortcuts";
import { addTicket, createProgram, scheduleProgram, updateProgram } from "../../lib/staff.functions";
import { PROGRAM_KINDS } from "../../lib/validate";
import { useDraftSaved } from "../assistant/useDraftSaved";
import { onlySettingsChanged } from "../settings/sections";
import { useSettings } from "../settings/SettingsDialog";
import { checkPlan, datesByMonth, draftFields, followDate, hostNames, weekdayOf, kindCapacity, planDates, lengthChoices, lengthText, serverField, todayIn, type ProgramDraft, type TicketErrors } from "./facts";
import { KIND_ICON } from "./kinds";
import { SessionFields } from "./ProgramDialogs";
import { FieldBox, HostField } from "./ProgramForm";
import {
  WEEKS_FOR_KIND,
  WIZARD_STEPS,
  WIZARD_STEP_LABEL,
  createdFacts,
  fillWizard,
  hasErrors,
  newTicketRow,
  reachableStep,
  scheduleSummary,
  stepErrors,
  MAX_TICKETS,
  ticketRowErrors,
  ticketSummary,
  ticketText,
  type SchedulePlan,
  type TicketPlan,
  type TicketRow,
  type WizardDraft,
  type WizardErrors,
  type WizardStep,
} from "./wizard";

type Kind = Schemas["ProgramKind"];
type CreatePart = "program" | "sessions" | "ticket" | "publish";
type Created = { id?: string; sessions?: boolean; tickets?: string[]; published?: boolean };

// WHY: Saved work cannot change on retry, so its steps close once the API has it.
function closedStep(step: WizardStep, created: Created): boolean {
  if (step === "kind" || step === "details") return Boolean(created.id);
  if (step === "schedule") return Boolean(created.sessions);
  return false;
}

const sendNew = (input: Parameters<typeof createProgram>[0]["data"]) => createProgram({ data: input });
const sendSchedule = (input: Parameters<typeof scheduleProgram>[0]["data"]) => scheduleProgram({ data: input });
const sendTicket = (input: Parameters<typeof addTicket>[0]["data"]) => addTicket({ data: input });
const sendPublish = (input: Parameters<typeof updateProgram>[0]["data"]) => updateProgram({ data: input });

const icon = { "aria-hidden": true, focusable: false } as const;

const STEP_TITLE: Record<WizardStep, string> = {
  kind: "Choose a kind",
  details: "Add the details",
  schedule: "Set the schedule",
  ticket: "Set ticket prices",
  review: "Review and create",
};

const KIND_HINT: Record<Kind, string> = {
  group_class: "Many members at a set time, every week.",
  event: "A one-off or a short run, like a seminar.",
  appointment: "One member at a time, like personal training.",
};

const FAILED_TITLE: Record<CreatePart, string> = {
  program: "The program was not created",
  sessions: "The program was created. The sessions were not added",
  ticket: "The program was created. Not every ticket was added",
  publish: "The program was created. It was not published",
};

const FIELD_ORDER = ["name", "capacity", "duration", "location", "time", "date", "weeks", "label", "amount"] as const;
const FIELD_ID: Record<(typeof FIELD_ORDER)[number], string> = {
  name: "program-name",
  capacity: "program-capacity",
  duration: "program-duration",
  location: "program-location",
  time: "sessions-time",
  date: "sessions-date",
  weeks: "sessions-weeks",
  label: "ticket-0-label",
  amount: "ticket-0-amount",
};

function focusField(id: string) {
  const field = document.getElementById(id);
  field?.scrollIntoView({ block: "center" });
  field?.focus();
}

function focusFirstError(errors: WizardErrors) {
  const first = FIELD_ORDER.find((key) => errors[key]);
  if (first) focusField(FIELD_ID[first]);
}

const draftOf = (search: object) => ("draft" in search ? search.draft : undefined);

function focusOnMount(node: HTMLElement | null) {
  node?.focus();
}

const STEP_HINT: Record<WizardStep, string> = {
  kind: "Class, event, or appointment",
  details: "Name, length, spots, location",
  schedule: "First sessions, or skip",
  ticket: "Prices to sell, or skip",
  review: "Check it, then create",
};

function stepChoice(step: WizardStep, draft: WizardDraft, currency: string): string {
  if (step === "kind") return PROGRAM_KIND_LABEL[draft.program.kind];
  if (step === "details") return draft.program.name.trim();
  if (step === "schedule") return draft.schedule.on ? scheduleSummary(draft.schedule).count : "Skipped";
  if (step === "ticket") return draft.ticket.on ? ticketSummary(draft.ticket, currency) : "Skipped";
  return STEP_HINT.review;
}

function withStepOn(draft: WizardDraft, step: WizardStep): WizardDraft {
  if (step === "schedule") return { ...draft, schedule: { ...draft.schedule, on: true } };
  if (step === "ticket") return { ...draft, ticket: { ...draft.ticket, on: true } };
  return draft;
}

export function NewProgram({
  step,
  onStep,
  staff,
  draft,
}: {
  step?: WizardStep;
  draft?: Schemas["AssistantProgramDraft"];
  onStep: (step: WizardStep, replace?: boolean) => void;
  staff: readonly Schemas["ProgramHost"][];
}) {
  const can = useCan();
  if (!can("programs:manage")) {
    return (
      <div className="page program-wizard">
        <PageHead title="New program" />
        <div className="list-state" role="status">
          <p className="list-state__title">Your role cannot change programs.</p>
        </div>
      </div>
    );
  }
  return <Wizard requested={step} onStep={onStep} staff={staff} drafted={draft} />;
}

function Wizard({
  requested,
  onStep,
  staff,
  drafted,
}: {
  requested?: WizardStep;
  drafted?: Schemas["AssistantProgramDraft"];
  onStep: (step: WizardStep, replace?: boolean) => void;
  staff: readonly Schemas["ProgramHost"][];
}) {
  const organization = useOrganization();
  const desk = useDeskLocation();
  const settings = useSettings();
  const navigate = useNavigate();
  const toast = useToast();
  const modKey = useModKeyLabel();
  const draftSaved = useDraftSaved();
  const creating = useAction(sendNew);
  const scheduling = useAction(sendSchedule);
  const ticketing = useAction(sendTicket);
  const publishing = useAction(sendPublish);
  const [programKey] = useIdempotencyKey();
  const currency = organization.currency;
  const form = useRef<HTMLFormElement>(null);
  const saved = useRef(false);

  const [draft, setDraft] = useState<WizardDraft>(() => {
    const blank: WizardDraft = {
      program: {
        name: "",
        kind: "group_class",
        locationId: desk?.id ?? organization.locations[0]?.id ?? "",
        hostIds: [],
        duration: "60",
        capacity: "12",
        description: "",
        published: false,
      },
      schedule: (() => {
        const date = todayIn(organization.timezone);
        return { on: true, date, time: "18:30", weeks: WEEKS_FOR_KIND.group_class, weekdays: [weekdayOf(date)] };
      })(),
      ticket: { on: true, rows: [newTicketRow()] },
    };
    return drafted ? fillWizard(blank, drafted) : blank;
  });
  const [touched, setTouched] = useState(false);
  const [scheduleTouched, setScheduleTouched] = useState(Boolean(drafted?.schedule));
  const [checked, setChecked] = useState<Partial<Record<WizardStep, boolean>>>({});
  const [furthest, setFurthest] = useState(0);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ part: CreatePart; error: Failure } | null>(null);
  const [created, setCreated] = useState<Created>({});

  const firstLocation = organization.locations[0]?.id;
  if (firstLocation && draft.program.locationId === "") {
    setDraft((current) => ({ ...current, program: { ...current.program, locationId: firstLocation } }));
  }

  const reachable = reachableStep(requested, draft, currency);
  const step = closedStep(reachable, created) ? "review" : reachable;
  const index = WIZARD_STEPS.indexOf(step);
  const reached = Math.max(furthest, index);
  const locked = Boolean(created.id);
  const errors = stepErrors(step, withStepOn(draft, step), currency);
  const shown: WizardErrors = checked[step] ? errors : {};

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      touched && !locked && !saved.current && (current.pathname !== next.pathname || draftOf(current.search) !== draftOf(next.search)) && !onlySettingsChanged(current, next),
    enableBeforeUnload: () => touched && !locked && !saved.current,
    withResolver: true,
  });
  useShortcut("Enter", () => form.current?.requestSubmit(), { mod: true, enabled: !pending && blocker.status !== "blocked" });

  function go(next: WizardStep) {
    setFurthest((current) => Math.max(current, WIZARD_STEPS.indexOf(next)));
    onStep(next);
  }

  // WHY: The address can ask for a later step than the draft allows. Without this, the first digit of a missing price would leave the step.
  function edited() {
    setTouched(true);
    if (requested && requested !== reachable) onStep(reachable, true);
  }

  function setProgram<K extends keyof ProgramDraft>(key: K, value: ProgramDraft[K]) {
    setDraft((current) => ({ ...current, program: { ...current.program, [key]: value } }));
    edited();
  }

  function setSchedule(change: Partial<SchedulePlan>) {
    setDraft((current) => ({ ...current, schedule: { ...current.schedule, ...change } }));
    setScheduleTouched(true);
    edited();
  }

  function setRows(change: (rows: TicketRow[]) => TicketRow[]) {
    setDraft((current) => ({ ...current, ticket: { ...current.ticket, rows: change(current.ticket.rows) } }));
    edited();
  }

  function setTicket(change: Partial<TicketPlan>) {
    setDraft((current) => ({ ...current, ticket: { ...current.ticket, ...change } }));
    edited();
  }

  function chooseKind(kind: Kind) {
    setDraft((current) => ({
      ...current,
      program: { ...current.program, kind, capacity: kindCapacity(kind, current.program.kind === "appointment" ? "12" : current.program.capacity) },
      schedule: scheduleTouched ? current.schedule : { ...current.schedule, weeks: WEEKS_FOR_KIND[kind] },
    }));
    edited();
  }

  function advance() {
    if (hasErrors(errors)) {
      setChecked((current) => ({ ...current, [step]: true }));
      if (step === "ticket") {
        const rows = ticketRowErrors(draft.ticket, currency);
        const index = rows.findIndex((row) => row.label || row.amount);
        focusField(`ticket-${index}-${rows[index]?.label ? "label" : "amount"}`);
      } else {
        focusFirstError(errors);
      }
      return;
    }
    if (step === "schedule") setSchedule({ on: true });
    if (step === "ticket") setTicket({ on: true });
    const next = WIZARD_STEPS[index + 1];
    if (next) go(next);
  }

  function skip() {
    if (step === "schedule") setSchedule({ on: false });
    if (step === "ticket") setTicket({ on: false });
    setChecked((current) => ({ ...current, [step]: false }));
    const next = WIZARD_STEPS[index + 1];
    if (next) go(next);
  }

  async function create(publish: boolean) {
    if (pending) return;
    setPending(true);
    setFailure(null);
    const done: Created = { ...created };
    const slug = organization.slug;
    const stop = (part: CreatePart, error: Failure) => {
      setPending(false);
      setFailure({ part, error });
    };

    if (!done.id) {
      const result = await creating.run({ slug, idempotencyKey: programKey, kind: draft.program.kind, ...draftFields({ ...draft.program, published: false }) });
      if (!result.ok) {
        if (result.error.code === "validation_failed") {
          setPending(false);
          setChecked((current) => ({ ...current, details: true }));
          go("details");
          return;
        }
        return stop("program", result.error);
      }
      draftSaved();
      done.id = result.data.id;
      setCreated({ ...done });
    }
    const id = done.id;

    if (draft.schedule.on && !done.sessions) {
      const { date, time, weeks, weekdays } = draft.schedule;
      const result = await scheduling.run({ slug, id, date, time, weeks: Number(weeks), weekdays });
      if (!result.ok) return stop("sessions", result.error);
      done.sessions = true;
      setCreated({ ...done });
    }

    if (draft.ticket.on) {
      for (const row of draft.ticket.rows.filter((item) => !done.tickets?.includes(item.key))) {
        const amountMinor = parseAmountToMinor(row.amount, currency) ?? 0;
        const result = await ticketing.run({ slug, id, idempotencyKey: row.key, label: row.label.trim(), amount_minor: amountMinor });
        if (!result.ok) return stop("ticket", result.error);
        done.tickets = [...(done.tickets ?? []), row.key];
        setCreated({ ...done });
      }
    }

    if (publish && !done.published) {
      const result = await publishing.run({ slug, id, published: true });
      if (!result.ok) return stop("publish", result.error);
      done.published = true;
      setCreated({ ...done });
    }

    toast.show({ tone: "success", title: "Program created", body: createdFacts(draft, publish) });
    saved.current = true;
    // WHY: Replace the new-program route in history so Back returns to the list.
    void navigate({ to: "/$org/programs/$programId", params: { org: slug, programId: id }, replace: true });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (step === "review") void create(draft.ticket.on);
    else advance();
  }

  const server = creating.error?.code === "validation_failed" ? creating.error.details : undefined;
  const next = WIZARD_STEPS[index + 1];
  const previous = WIZARD_STEPS[index - 1];
  const canGoBack = Boolean(previous) && !(previous && closedStep(previous, created));
  const savedTickets = created.tickets ?? [];

  return (
    <div className="page program-wizard">
      <PageHead title="New program" meta={`Step ${index + 1} of ${WIZARD_STEPS.length} · ${WIZARD_STEP_LABEL[step]}`} />
      <div className="program-wizard__body">
        <Progress step={step} reached={reached} created={created} draft={draft} currency={currency} onGo={go} />

        <form ref={form} className="program-wizard__form" onSubmit={onSubmit} noValidate>
          <h2 key={step} className="program-wizard__title" tabIndex={-1} ref={step === "review" ? focusOnMount : undefined}>
            {STEP_TITLE[step]}
          </h2>

          {step === "kind" ? (
            <fieldset className="program-wizard__kinds">
              <legend className="visually-hidden">Kind</legend>
              {PROGRAM_KINDS.map((kind) => (
                <label key={kind} className="program-wizard__kind">
                  <input
                    type="radio"
                    name="program-kind"
                    className="program-kind__input"
                    value={kind}
                    checked={draft.program.kind === kind}
                    autoFocus={draft.program.kind === kind}
                    onChange={() => chooseKind(kind)}
                  />
                  <span className="program-wizard__kind-top">
                    <span className="program-wizard__kind-tile">
                      <Icon name={KIND_ICON[kind]} size={18} {...icon} />
                    </span>
                    <span className="program-wizard__kind-radio" aria-hidden="true" />
                  </span>
                  <span className="program-wizard__kind-title">{PROGRAM_KIND_LABEL[kind]}</span>
                  <span className="program-wizard__kind-hint">{KIND_HINT[kind]}</span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {step === "details" ? (
            <DetailsStep
              draft={draft.program}
              errors={{
                name: shown.name ?? serverField(server?.name, "Name"),
                location: shown.location ?? serverField(server?.location_id, "Location"),
                duration: shown.duration ?? serverField(server?.duration_minutes, "Length"),
                capacity: shown.capacity ?? serverField(server?.capacity, "Spots"),
                host: serverField(server?.host_ids, "Hosts"),
              }}
              staff={staff}
              onChange={setProgram}
              onAddLocation={() => settings.open("locations")}
            />
          ) : null}

          {step === "schedule" ? (
            <div className="program-form__fields">
              <SessionFields
                duration={Number(draft.program.duration) || 0}
                capacity={Number(draft.program.capacity) || 0}
                plan={{
                  date: draft.schedule.date,
                  setDate: (date) => setSchedule({ date, weekdays: followDate(draft.schedule.weekdays, draft.schedule.date, date) }),
                  time: draft.schedule.time,
                  setTime: (time) => setSchedule({ time }),
                  weeks: draft.schedule.weeks,
                  setWeeks: (weeks) => setSchedule({ weeks }),
                  weekdays: draft.schedule.weekdays,
                  setWeekdays: (weekdays) => setSchedule({ weekdays }),
                  errors: { date: shown.date, time: shown.time, weeks: shown.weeks, weekdays: shown.weekdays },
                  summary: scheduleSummary(draft.schedule),
                }}
              />
              {hasErrors(checkPlan(draft.schedule)) ? null : (
                <SessionList dates={planDates({ ...draft.schedule, weeks: Number(draft.schedule.weeks) })} />
              )}
            </div>
          ) : null}

          {step === "ticket" ? (
            <div className="program-form__fields">
              <TicketRows
                rows={draft.ticket.rows}
                saved={savedTickets}
                errors={checked.ticket ? ticketRowErrors(draft.ticket, currency) : []}
                currency={currency}
                onChange={(key, change) => setRows((rows) => rows.map((row) => (row.key === key ? { ...row, ...change } : row)))}
                onAdd={() => {
                  setRows((rows) => [...rows, newTicketRow()]);
                  setChecked((current) => ({ ...current, ticket: false }));
                }}
                onRemove={(key) => setRows((rows) => rows.filter((row) => row.key !== key))}
              />
            </div>
          ) : null}

          {step === "review" ? <Review draft={draft} staff={staff} currency={currency} locked={locked} done={created} onEdit={go} /> : null}

          {failure ? <FormNotice title={FAILED_TITLE[failure.part]} error={failure.error} after="Your details are kept." /> : null}

          <div className="program-wizard__footer">
            {canGoBack && previous ? (
              <Button type="button" variant="ghost" size="compact" onClick={() => go(previous)}>
                <Icon name="chevronLeft" size={14} {...icon} />
                Back
              </Button>
            ) : (
              <span />
            )}
            <div className="program-wizard__actions">
              {step === "schedule" || (step === "ticket" && savedTickets.length === 0) ? (
                <Button type="button" variant="ghost" size="compact" onClick={skip}>
                  Skip for now
                </Button>
              ) : null}
              {next ? (
                <Button type="submit" size="compact" aria-keyshortcuts="Meta+Enter Control+Enter">
                  Continue
                  <Kbd>{modKey}↵</Kbd>
                </Button>
              ) : (
                <CreateActions ticket={draft.ticket.on} pending={pending} onCreate={(publish) => void create(publish)} />
              )}
            </div>
          </div>
        </form>
      </div>

      <ConfirmDialog
        open={blocker.status === "blocked"}
        tone="critical"
        title="Discard this program?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </div>
  );
}

function Progress({
  step,
  reached,
  created,
  draft,
  currency,
  onGo,
}: {
  step: WizardStep;
  reached: number;
  created: Created;
  draft: WizardDraft;
  currency: string;
  onGo: (step: WizardStep) => void;
}) {
  const index = WIZARD_STEPS.indexOf(step);
  return (
    <nav aria-label="New program steps" className="program-wizard__progress">
      <ol className="program-wizard__track">
        {WIZARD_STEPS.map((item, position) => {
          const current = item === step;
          const done = !current && position <= reached && (position < index || !hasErrors(stepErrors(item, draft, currency)));
          const open = !current && position <= reached && !closedStep(item, created) && reachableStep(item, draft, currency) === item;
          const label = (
            <>
              <span className="program-wizard__mark" aria-hidden="true">
                {done ? <Icon name="check" size={12} {...icon} /> : position + 1}
              </span>
              <span className="program-wizard__text">
                <span className="program-wizard__label">{WIZARD_STEP_LABEL[item]}</span>
                <span className="program-wizard__note">{done ? stepChoice(item, draft, currency) : STEP_HINT[item]}</span>
              </span>
            </>
          );
          return (
            <li key={item} className="program-wizard__stop" data-state={current ? "current" : done ? "done" : "todo"}>
              {open ? (
                <button type="button" className="program-wizard__stop-button" onClick={() => onGo(item)}>
                  {label}
                </button>
              ) : (
                <span className="program-wizard__stop-button" aria-current={current ? "step" : undefined}>
                  {label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function TicketRows({
  rows,
  saved,
  errors,
  currency,
  onChange,
  onAdd,
  onRemove,
}: {
  rows: TicketRow[];
  saved: string[];
  errors: TicketErrors[];
  currency: string;
  onChange: (key: string, change: Partial<TicketRow>) => void;
  onAdd: () => void;
  onRemove: (key: string) => void;
}) {
  return (
    <div className="program-wizard__ticket-rows">
      {rows.map((row, index) => {
        const id = `ticket-${index}`;
        const error = errors[index] ?? {};
        const locked = saved.includes(row.key);
        return (
          <div key={row.key} className="program-wizard__ticket-row" data-saved={locked || undefined}>
            <FieldBox id={`${id}-label`} label="Name" error={error.label}>
              <Input
                id={`${id}-label`}
                className="program-input"
                value={row.label}
                readOnly={locked}
                maxLength={200}
                autoFocus={index === rows.length - 1}
                placeholder={index === 0 ? "Drop-in" : "Early bird"}
                onChange={(event) => onChange(row.key, { label: event.target.value })}
                aria-invalid={error.label ? true : undefined}
                aria-describedby={error.label ? `${id}-label-error` : undefined}
              />
            </FieldBox>
            <FieldBox id={`${id}-amount`} label="Price" error={error.amount}>
              <MoneyInput
                id={`${id}-amount`}
                currency={currency}
                placeholder={currencyDigits(currency) > 0 ? "0.00" : "0"}
                value={row.amount}
                readOnly={locked}
                invalid={Boolean(error.amount)}
                onChange={(event) => onChange(row.key, { amount: event.target.value })}
                aria-describedby={error.amount ? `${id}-amount-error` : undefined}
              />
            </FieldBox>
            {rows.length > 1 && !locked ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-compact"
                className="program-wizard__ticket-remove"
                aria-label={`Remove ${row.label.trim() || `ticket ${index + 1}`}`}
                onClick={() => onRemove(row.key)}
              >
                <Icon name="close" size={14} {...icon} />
              </Button>
            ) : null}
          </div>
        );
      })}
      {rows.length < MAX_TICKETS ? (
        <Button type="button" variant="ghost" size="compact" className="program-wizard__ticket-add" onClick={onAdd}>
          <Icon name="plus" size={14} {...icon} />
          Add another ticket
        </Button>
      ) : null}
    </div>
  );
}

function SessionList({ dates }: { dates: string[] }) {
  return (
    <ul className="program-wizard__months" aria-label="Sessions by month">
      {datesByMonth(dates).map(({ month, days }) => (
        <li key={month} className="program-wizard__month">
          <span className="program-wizard__month-name">
            {month}
            <span className="program-wizard__month-count">{days.length}</span>
          </span>
          <ul className="program-wizard__days">
            {days.map((day) => (
              <li key={day.date} className="program-wizard__day">
                {day.label}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

function DetailsStep({
  draft,
  staff,
  errors,
  onChange,
  onAddLocation,
}: {
  draft: ProgramDraft;
  staff: readonly Schemas["ProgramHost"][];
  errors: { name?: string; location?: string; duration?: string; capacity?: string; host?: string };
  onChange: <K extends keyof ProgramDraft>(key: K, value: ProgramDraft[K]) => void;
  onAddLocation: () => void;
}) {
  const organization = useOrganization();
  const lengths = lengthChoices(Number(draft.duration));
  return (
    <div className="program-form__fields">
      <FieldBox id="program-name" label="Name" error={errors.name} wide>
        <Input
          id="program-name"
          className="program-input"
          autoFocus
          autoComplete="off"
          maxLength={200}
          placeholder={draft.kind === "appointment" ? "PT with Aina" : draft.kind === "event" ? "Deadlift Seminar" : "Yoga Flow"}
          value={draft.name}
          onChange={(event) => onChange("name", event.target.value)}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? "program-name-error" : undefined}
        />
      </FieldBox>
      <div className="program-form__row">
        <HostField hosts={staff} values={draft.hostIds} onChange={(hostIds) => onChange("hostIds", hostIds)} error={errors.host} />
        <FieldBox id="program-duration" label="Length" error={errors.duration}>
          <Select
            id="program-duration"
            className="program-input"
            value={draft.duration}
            options={lengths.map((minutes) => ({ value: String(minutes), label: lengthText(minutes) }))}
            onValueChange={(duration) => onChange("duration", duration)}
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
              onChange={(event) => onChange("capacity", event.target.value)}
              aria-invalid={errors.capacity ? true : undefined}
              aria-describedby={errors.capacity ? "program-capacity-error program-capacity-unit" : "program-capacity-unit"}
            />
            <span id="program-capacity-unit" className="program-input__unit">
              per session
            </span>
          </span>
        </FieldBox>
      </div>
      <FieldBox id="program-location" label="Location" error={errors.location}>
        <Select
          id="program-location"
          searchable
          searchLabel="Search locations"
          className="program-input"
          value={draft.locationId}
          placeholder="No locations"
          options={organization.locations.map((location) => ({ value: location.id, label: location.name }))}
          onValueChange={(locationId) => onChange("locationId", locationId)}
          aria-invalid={errors.location ? true : undefined}
          aria-describedby={errors.location ? "program-location-error" : undefined}
        />
        {organization.locations.length ? null : (
          <button type="button" className="program-form__link" onClick={onAddLocation}>
            Add a location
          </button>
        )}
      </FieldBox>
    </div>
  );
}

function Review({
  draft,
  staff,
  currency,
  locked,
  done,
  onEdit,
}: {
  draft: WizardDraft;
  staff: readonly Schemas["ProgramHost"][];
  currency: string;
  locked: boolean;
  done: { sessions?: boolean };
  onEdit: (step: WizardStep) => void;
}) {
  const organization = useOrganization();
  const program = draft.program;
  const location = organization.locations.find((item) => item.id === program.locationId)?.name;
  const schedule = scheduleSummary(draft.schedule);
  return (
    <div className="program-wizard__review">
      <ReviewGroup title="Details" onEdit={locked ? undefined : () => onEdit("details")}>
        <dl className="program-wizard__facts">
          <ReviewFact label="Name">{program.name.trim()}</ReviewFact>
          <ReviewFact label="Kind">{PROGRAM_KIND_LABEL[program.kind]}</ReviewFact>
          <ReviewFact label="Hosts">{hostNames(program.hostIds, staff) || "No host"}</ReviewFact>
          <ReviewFact label="Length">{lengthText(Number(program.duration))}</ReviewFact>
          <ReviewFact label="Spots">{program.capacity} per session</ReviewFact>
          {location ? <ReviewFact label="Location">{location}</ReviewFact> : null}
        </dl>
      </ReviewGroup>
      <ReviewGroup title="Schedule" onEdit={done.sessions ? undefined : () => onEdit("schedule")}>
        <p className="program-wizard__summary">
          {draft.schedule.on ? (
            <>
              <strong>{schedule.count}</strong> · {schedule.detail}
            </>
          ) : (
            "No sessions yet. You can add them on the program page."
          )}
        </p>
      </ReviewGroup>
      <ReviewGroup
        title={draft.ticket.on && draft.ticket.rows.length > 1 ? "Tickets" : "Ticket"}
        missing={!draft.ticket.on}
        editLabel={draft.ticket.on ? undefined : "Add ticket"}
        onEdit={() => onEdit("ticket")}
      >
        {draft.ticket.on ? (
          <ul className="program-wizard__tickets">
            {draft.ticket.rows.map((row) => (
              <li key={row.key}>{ticketText(row, currency)}</li>
            ))}
          </ul>
        ) : (
          <p className="program-wizard__summary">Add a ticket to publish. Without one, the program stays staff only and members cannot book.</p>
        )}
      </ReviewGroup>
    </div>
  );
}

function ReviewGroup({
  title,
  missing,
  editLabel,
  onEdit,
  children,
}: {
  title: string;
  missing?: boolean;
  editLabel?: string;
  onEdit?: () => void;
  children: ReactNode;
}) {
  return (
    <section className="program-wizard__group" aria-label={title} data-missing={missing || undefined}>
      <div className="program-wizard__group-head">
        <h3>{title}</h3>
        {onEdit ? (
          <Button
            type="button"
            variant={editLabel ? "secondary" : "ghost"}
            size="compact"
            onClick={onEdit}
            aria-label={editLabel ? undefined : `Edit ${title.toLowerCase()}`}
          >
            {editLabel ?? "Edit"}
          </Button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function ReviewFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function CreateActions({ ticket, pending, onCreate }: { ticket: boolean; pending: boolean; onCreate: (publish: boolean) => void }) {
  if (!ticket) {
    return (
      <Button type="submit" size="compact" disabled={pending} aria-busy={pending || undefined}>
        {pending ? "Creating…" : "Create program"}
      </Button>
    );
  }
  return (
    <>
      <Button type="button" variant="secondary" size="compact" disabled={pending} onClick={() => onCreate(false)}>
        Create as staff only
      </Button>
      <Button type="submit" size="compact" disabled={pending} aria-busy={pending || undefined}>
        {pending ? "Creating…" : "Create and publish"}
      </Button>
    </>
  );
}
