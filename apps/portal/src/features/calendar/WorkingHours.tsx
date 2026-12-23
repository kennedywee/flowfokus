import { useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { PageHead, SubmitButton } from "../../components/ui";
import { failureMessage } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { useCan, useDeskLocation, useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { addTimeOff, removeTimeOff, saveHostHours } from "../../lib/staff.functions";
import { SaleDialog } from "../sales/SaleDialogs";
import { WEEKDAYS, dayError, nextHours, sameHours, timeOffText, type Hours } from "./hours";

const sendHours = (input: Parameters<typeof saveHostHours>[0]["data"]) => saveHostHours({ data: input });
const sendTimeOff = (input: Parameters<typeof addTimeOff>[0]["data"]) => addTimeOff({ data: input });
const sendRemoval = (input: Parameters<typeof removeTimeOff>[0]["data"]) => removeTimeOff({ data: input });
const icon = { "aria-hidden": true, focusable: false } as const;

type Host = Schemas["HostAvailability"];

export function WorkingHours({ availability, hostId, today }: { availability: Result<Host[]>; hostId?: string; today: string }) {
  const organization = useOrganization();
  const navigate = useNavigate();
  const [drafts, setDrafts] = useState<Record<string, Hours[] | null>>({});
  const hosts = availability.ok ? availability.data : [];
  const host = hosts.find(({ id }) => id === hostId) ?? hosts[0];
  return (
    <div className="page working-hours">
      <PageHead title="Working hours" meta={hosts.length === 1 ? host?.name : undefined}>
        {host && hosts.length > 1 ? (
          <Select
            aria-label="Staff member"
            searchable
            className="working-hours__host"
            value={host.id}
            options={hosts.map(({ id, name }) => ({ value: id, label: name }))}
            searchLabel="Search staff"
            onValueChange={(next) => void navigate({ to: "/$org/calendar/hours", params: { org: organization.slug }, search: { host: next }, replace: true })}
          />
        ) : null}
      </PageHead>
      {!availability.ok ? (
        <p className="list-state" role="alert">
          The working hours did not load. {failureMessage(availability.error)}
        </p>
      ) : host ? (
        <>
          <WeekHours
            key={host.id}
            host={host}
            hours={drafts[host.id] ?? host.hours}
            onChange={(next) => setDrafts((current) => ({ ...current, [host.id]: next }))}
          />
          <TimeOff key={`${host.id} off`} host={host} today={today} />
        </>
      ) : null}
    </div>
  );
}

function WeekHours({ host, hours, onChange }: { host: Host; hours: Hours[]; onChange: (hours: Hours[] | null) => void }) {
  const organization = useOrganization();
  const desk = useDeskLocation();
  const editable = useCan()("programs:manage") && desk !== null;
  const router = useRouter();
  const toast = useToast();
  const action = useAction(sendHours);
  const [checked, setChecked] = useState(false);
  const locked = !editable || action.pending;
  const replace = (at: number, next: Partial<Hours>) => onChange(hours.map((item, index) => (index === at ? { ...item, ...next } : item)));

  async function submit() {
    setChecked(true);
    if (WEEKDAYS.some(({ weekday }) => dayError(hours, weekday))) return;
    const result = await action.run({ slug: organization.slug, id: host.id, hours });
    if (!result.ok) return;
    setChecked(false);
    await router.invalidate();
    onChange(null);
    toast.show({ tone: "success", title: `Working hours saved · ${host.name}` });
  }

  return (
    <form
      noValidate
      aria-label={`Weekly hours of ${host.name}`}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <ul className="week-hours">
        {WEEKDAYS.map(({ weekday, label }) => {
          const error = checked ? dayError(hours, weekday) : undefined;
          const items = hours.flatMap((item, index) => (item.weekday === weekday ? [{ item, index }] : []));
          return (
            <li key={weekday} className="week-hours__day" aria-label={label}>
              <span className="week-hours__label">{label}</span>
              <div className="week-hours__periods">
                {items.length ? null : <span className="week-hours__off">Off</span>}
                {items.map(({ item, index }) => (
                  <div key={index} className="week-hours__period">
                    <Input
                      type="time"
                      step={300}
                      aria-label={`${label} from`}
                      aria-invalid={error ? true : undefined}
                      value={item.starts_at}
                      disabled={locked}
                      onChange={(event) => replace(index, { starts_at: event.target.value })}
                    />
                    <span aria-hidden="true">–</span>
                    <Input
                      type="time"
                      step={300}
                      aria-label={`${label} to`}
                      aria-invalid={error ? true : undefined}
                      value={item.ends_at}
                      disabled={locked}
                      onChange={(event) => replace(index, { ends_at: event.target.value })}
                    />
                    {organization.locations.length > 1 ? (
                      <Select
                        aria-label={`${label} location`}
                        className="week-hours__location"
                        value={item.location_id}
                        disabled={locked}
                        options={organization.locations.map(({ id, name }) => ({ value: id, label: name }))}
                        onValueChange={(next) => replace(index, { location_id: next })}
                      />
                    ) : null}
                    {editable ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-compact"
                        aria-label={`Remove ${label} ${item.starts_at} to ${item.ends_at}`}
                        disabled={locked}
                        onClick={() => onChange(hours.filter((_, at) => at !== index))}
                      >
                        <Icon name="close" {...icon} />
                      </Button>
                    ) : null}
                  </div>
                ))}
                {error ? (
                  <p className="settings-field__error" role="alert">
                    {error}
                  </p>
                ) : null}
              </div>
              {editable ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-compact"
                  aria-label={`Add hours on ${label}`}
                  disabled={locked}
                  onClick={() => onChange([...hours, nextHours(hours, weekday, items.at(-1)?.item.location_id ?? desk.id)])}
                >
                  <Icon name="plus" {...icon} />
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {action.error ? <FormNotice title="The hours were not saved" error={action.error} /> : null}
      {editable ? (
        <div className="working-hours__save">
          <SubmitButton compact pending={action.pending} pendingLabel="Saving…" disabled={sameHours(hours, host.hours)}>
            Save hours
          </SubmitButton>
        </div>
      ) : null}
    </form>
  );
}

function TimeOff({ host, today }: { host: Host; today: string }) {
  const organization = useOrganization();
  const editable = useCan()("programs:manage");
  const router = useRouter();
  const removal = useAction(sendRemoval);
  const [adding, setAdding] = useState(false);
  return (
    <section className="time-off" aria-labelledby="time-off-title">
      <header className="time-off__head">
        <h2 id="time-off-title">Time off</h2>
        {editable ? (
          <Button type="button" variant="secondary" size="compact" onClick={() => setAdding(true)}>
            <Icon name="plus" {...icon} />
            Add time off
          </Button>
        ) : null}
      </header>
      {host.time_off.length ? (
        <ul className="time-off__list">
          {host.time_off.map((item) => {
            const text = timeOffText(item, organization.timezone);
            return (
              <li key={item.id}>
                <span>{text}</span>
                {editable ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-compact"
                    aria-label={`Remove time off ${text}`}
                    disabled={removal.pending}
                    onClick={async () => {
                      const result = await removal.run({ slug: organization.slug, id: host.id, timeOffId: item.id });
                      if (result.ok) await router.invalidate();
                    }}
                  >
                    <Icon name="close" {...icon} />
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="time-off__none">No time off</p>
      )}
      {removal.error ? <FormNotice title="The time off was not removed" error={removal.error} /> : null}
      {adding ? <TimeOffDialog host={host} today={today} onClose={() => setAdding(false)} /> : null}
    </section>
  );
}

function TimeOffDialog({ host, today, onClose }: { host: Host; today: string; onClose: () => void }) {
  const organization = useOrganization();
  const router = useRouter();
  const action = useAction(sendTimeOff);
  const [allDay, setAllDay] = useState(true);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [starts, setStarts] = useState("09:00");
  const [ends, setEnds] = useState("12:00");
  const [local, setLocal] = useState<string | null>(null);

  async function submit() {
    const wrong = !from || (allDay ? to < from : ends <= starts || !starts);
    setLocal(wrong ? (allDay ? "The last day must be on or after the first day" : "The end must be after the start") : null);
    if (wrong) return;
    const result = await action.run({
      slug: organization.slug,
      id: host.id,
      from,
      ...(allDay ? { to } : { starts_at: starts, ends_at: ends }),
    });
    if (!result.ok) return;
    onClose();
    void router.invalidate();
  }

  const field = (id: string, label: string, type: "date" | "time", value: string, onValue: (next: string) => void) => (
    <div className="settings-field">
      <label className="settings-field__label" htmlFor={id}>
        {label}
      </label>
      <Input
        id={id}
        type={type}
        className="settings-input"
        min={type === "date" ? today : undefined}
        value={value}
        disabled={action.pending}
        aria-invalid={local ? true : undefined}
        aria-describedby={local ? "time-off-error" : undefined}
        onChange={(event) => onValue(event.target.value)}
      />
    </div>
  );

  return (
    <SaleDialog
      title={`Time off · ${host.name}`}
      className="settings-form-dialog"
      pending={action.pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={() => (
        <SubmitButton compact pending={action.pending} pendingLabel="Adding…">
          Add time off
        </SubmitButton>
      )}
    >
      <label className="time-off__all-day" htmlFor="time-off-all-day">
        All day
        <Switch id="time-off-all-day" checked={allDay} disabled={action.pending} onCheckedChange={setAllDay} />
      </label>
      {allDay ? (
        <div className="book-dialog__pair">
          {field("time-off-from", "First day", "date", from, (next) => {
            setFrom(next);
            if (to < next) setTo(next);
          })}
          {field("time-off-to", "Last day", "date", to, setTo)}
        </div>
      ) : (
        <>
          {field("time-off-from", "Day", "date", from, setFrom)}
          <div className="book-dialog__pair">
            {field("time-off-starts", "From", "time", starts, setStarts)}
            {field("time-off-ends", "To", "time", ends, setEnds)}
          </div>
        </>
      )}
      {local ? (
        <p id="time-off-error" className="settings-field__error" role="alert">
          {local}
        </p>
      ) : null}
      {action.error ? <FormNotice title="The time off was not added" error={action.error} /> : null}
    </SaleDialog>
  );
}
