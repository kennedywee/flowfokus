import { useState, type ReactNode } from "react";
import { MoneyInput } from "@/components/ui/money-input";
import { useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Icon } from "@/components/ui/icon";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { SubmitButton } from "../../components/ui";
import { currencyDigits, failureMessage, parseAmountToMinor } from "../../lib/format";
import { useAction, useIdempotencyKey } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { addTicket, archivePrice, scheduleProgram, updatePrice } from "../../lib/staff.functions";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SaleDialog } from "../sales/SaleDialogs";
import {
  WEEKDAYS,
  WEEK_OPTIONS,
  checkPlan,
  checkTicket,
  endClock,
  followDate,
  planDates,
  planSummary,
  priceState,
  serverField,
  sessionsAdded,
  todayIn,
  weekdayName,
  weekdayOf,
  type PlanErrors,
  type TicketErrors,
} from "./facts";

const sendSchedule = (input: Parameters<typeof scheduleProgram>[0]["data"]) => scheduleProgram({ data: input });
const sendTicket = (input: Parameters<typeof addTicket>[0]["data"]) => addTicket({ data: input });
const sendPriceChange = (input: Parameters<typeof updatePrice>[0]["data"]) => updatePrice({ data: input });
const sendArchive = (input: Parameters<typeof archivePrice>[0]["data"]) => archivePrice({ data: input });

const icon = { "aria-hidden": true, focusable: false } as const;

function DialogField({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="program-field">
      <label className="program-field__label" htmlFor={id}>
        {label}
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

function useAddSessions(program: Schemas["ProgramDetail"], onAdded: () => void) {
  const organization = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const action = useAction(sendSchedule);
  const [date, setDate] = useState(() => todayIn(organization.timezone));
  const [time, setTime] = useState("18:30");
  const [weeks, setWeeks] = useState(program.kind === "event" ? "1" : "4");
  const [weekdays, setWeekdays] = useState<number[]>(() => [weekdayOf(date)]);
  const [errors, setErrors] = useState<PlanErrors>({});
  const plan = { date, time, weeks: Number(weeks) || 1, weekdays };

  function changeDate(next: string) {
    setWeekdays((current) => followDate(current, date, next));
    setDate(next);
  }

  async function submit() {
    const found = checkPlan({ date, time, weeks, weekdays });
    setErrors(found);
    if (found.date || found.time || found.weeks || found.weekdays) return;
    const before = program.occurrences.length;
    const result = await action.run({ slug: organization.slug, id: program.id, date, time, weeks: Number(weeks), weekdays });
    if (!result.ok) return;
    const added = sessionsAdded(result.data.occurrences.length - before, planDates(plan).length, program.capacity);
    toast.show({ tone: "success", ...added });
    void router.invalidate();
    onAdded();
  }

  return { date, setDate: changeDate, time, setTime, weeks, setWeeks, weekdays, setWeekdays, errors, action, submit, summary: planSummary(plan) };
}

export interface SessionFieldsState {
  date: string;
  setDate: (date: string) => void;
  time: string;
  setTime: (time: string) => void;
  weeks: string;
  setWeeks: (weeks: string) => void;
  weekdays: number[];
  setWeekdays: (weekdays: number[]) => void;
  errors: PlanErrors;
  summary: { count: string; detail: string };
}

export function SessionFields({ duration, capacity, plan }: { duration: number; capacity: number; plan: SessionFieldsState }) {
  return (
    <>
      <div className="program-dialog__row">
        <DialogField id="sessions-time" label="Starts at" error={plan.errors.time}>
          <span className="program-input program-input--suffix" data-invalid={plan.errors.time ? true : undefined}>
            <input
              id="sessions-time"
              type="time"
              step={300}
              className="program-input__bare"
              value={plan.time}
              autoFocus
              onChange={(event) => plan.setTime(event.target.value)}
              aria-invalid={plan.errors.time ? true : undefined}
              aria-describedby={plan.errors.time ? "sessions-time-error" : undefined}
            />
            <span className="program-input__unit">to {endClock(plan.time, duration)}</span>
          </span>
        </DialogField>
        <DialogField id="sessions-date" label="From" error={plan.errors.date}>
          <Input
            id="sessions-date"
            type="date"
            className="program-input"
            value={plan.date}
            onChange={(event) => plan.setDate(event.target.value)}
            aria-invalid={plan.errors.date ? true : undefined}
            aria-describedby={plan.errors.date ? "sessions-date-error" : undefined}
          />
        </DialogField>
        <DialogField id="sessions-weeks" label="Repeat weekly for" error={plan.errors.weeks}>
          <Select id="sessions-weeks" className="program-input" value={plan.weeks} options={WEEK_OPTIONS} onValueChange={plan.setWeeks} />
        </DialogField>
      </div>
      <div className="program-field">
        <span className="program-field__label" id="sessions-days-label">
          Days
        </span>
        <ToggleGroup
          multiple
          className="program-days"
          aria-labelledby="sessions-days-label"
          aria-describedby={plan.errors.weekdays ? "sessions-days-error" : undefined}
          value={plan.weekdays.map(String)}
          onValueChange={(values: string[]) => plan.setWeekdays(values.map(Number))}
        >
          {WEEKDAYS.map((day) => (
            <ToggleGroupItem key={day} value={String(day)} className="program-days__day">
              {weekdayName(day)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {plan.errors.weekdays ? (
          <p id="sessions-days-error" className="program-field__error">
            {plan.errors.weekdays}
          </p>
        ) : null}
      </div>
      <p className="program-form__summary" aria-live="polite">
        <span className="program-form__summary-count">{plan.summary.count}</span>
        <span className="program-form__summary-detail">
          {plan.summary.detail} · {capacity} {capacity === 1 ? "spot" : "spots"} each
        </span>
      </p>
    </>
  );
}

export function AddSessionsDialog({ program, onClose }: { program: Schemas["ProgramDetail"]; onClose: () => void }) {
  const plan = useAddSessions(program, onClose);
  const { action } = plan;

  return (
    <SaleDialog
      title="Add sessions"
      wide
      className="program-dialog"
      pending={action.pending}
      onClose={onClose}
      onSubmit={() => void plan.submit()}
      submit={(shortcut) => (
        <SubmitButton compact pending={action.pending} pendingLabel="Adding…" aria-keyshortcuts="Meta+Enter Control+Enter">
          Add sessions
          {shortcut}
        </SubmitButton>
      )}
    >
      <SessionFields duration={program.duration_minutes} capacity={program.capacity} plan={plan} />
      {action.error ? <FormNotice title="No sessions were added" error={action.error} /> : null}
    </SaleDialog>
  );
}

function useNewTicket(program: Schemas["ProgramDetail"], onAdded: () => void) {
  const organization = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const action = useAction(sendTicket);
  const [ticketKey, renewTicketKey] = useIdempotencyKey();
  const currency = organization.currency;
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [local, setLocal] = useState<TicketErrors>({});
  const server = action.error?.code === "validation_failed" ? action.error.details : undefined;
  const labelError = local.label ?? serverField(server?.label, "Name");
  const amountError = local.amount ?? serverField(server?.amount_minor, "Price");

  async function submit() {
    const amountMinor = parseAmountToMinor(amount, currency);
    const found = checkTicket(label, amountMinor, currency);
    setLocal(found);
    if (found.label || found.amount || amountMinor === null) return;
    const result = await action.run({ slug: organization.slug, id: program.id, idempotencyKey: ticketKey, label: label.trim(), amount_minor: amountMinor });
    if (!result.ok) {
      if (result.error.code === "idempotency_key_reused") renewTicketKey();
      return;
    }
    toast.show({ tone: "success", title: "Ticket price added", body: `${label.trim()} is on sale for ${program.name}.` });
    void router.invalidate();
    onAdded();
  }

  return { label, setLabel, amount, setAmount, labelError, amountError, currency, action, submit };
}

export interface TicketFieldsState {
  label: string;
  setLabel: (label: string) => void;
  amount: string;
  setAmount: (amount: string) => void;
  labelError?: string;
  amountError?: string;
  currency: string;
}

export function TicketFields({ ticket }: { ticket: TicketFieldsState }) {
  return (
    <div className="program-dialog__row program-dialog__row--ticket">
      <DialogField id="ticket-label" label="Name" error={ticket.labelError}>
        <Input
          id="ticket-label"
          className="program-input"
          value={ticket.label}
          maxLength={200}
          autoFocus
          placeholder="Drop-in or Early bird"
          onChange={(event) => ticket.setLabel(event.target.value)}
          aria-invalid={ticket.labelError ? true : undefined}
          aria-describedby={ticket.labelError ? "ticket-label-error" : undefined}
        />
      </DialogField>
      <DialogField id="ticket-amount" label="Price" error={ticket.amountError}>
        <MoneyInput
          id="ticket-amount"
          currency={ticket.currency}
          placeholder={currencyDigits(ticket.currency) > 0 ? "0.00" : "0"}
          value={ticket.amount}
          invalid={Boolean(ticket.amountError)}
          onChange={(event) => ticket.setAmount(event.target.value)}
          aria-describedby={ticket.amountError ? "ticket-amount-error" : undefined}
        />
      </DialogField>
    </div>
  );
}

export function NewTicketDialog({ program, onClose }: { program: Schemas["ProgramDetail"]; onClose: () => void }) {
  const ticket = useNewTicket(program, onClose);
  const { action } = ticket;

  return (
    <SaleDialog
      title="New ticket"
      wide
      className="program-dialog"
      pending={action.pending}
      onClose={onClose}
      onSubmit={() => void ticket.submit()}
      submit={(shortcut) => (
        <SubmitButton compact pending={action.pending} pendingLabel="Adding…" aria-keyshortcuts="Meta+Enter Control+Enter">
          Add ticket
          {shortcut}
        </SubmitButton>
      )}
    >
      <TicketFields ticket={ticket} />
      {action.error && action.error.code !== "validation_failed" ? (
        <FormNotice title="The ticket price was not added" error={action.error} />
      ) : null}
    </SaleDialog>
  );
}

export function TicketMenu({ price }: { price: Schemas["Price"] }) {
  const organization = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const change = useAction(sendPriceChange);
  const archive = useAction(sendArchive);
  const [confirming, setConfirming] = useState(false);

  async function toggle() {
    const result = await change.run({ slug: organization.slug, id: price.id, available: !price.available });
    if (result.ok) {
      toast.show({ tone: "success", title: price.available ? "Price taken off sale" : "Price on sale again", body: price.label });
      void router.invalidate();
    } else {
      toast.show({ tone: "error", title: "The price did not change", body: failureMessage(result.error) });
    }
  }

  async function archiveNow() {
    const result = await archive.run({ slug: organization.slug, id: price.id });
    if (result.ok) {
      setConfirming(false);
      toast.show({ tone: "success", title: "Price archived" });
      void router.invalidate();
    } else {
      setConfirming(false);
      toast.show({ tone: "error", title: "The price was not archived", body: failureMessage(result.error) });
    }
  }

  if (priceState(price) === "archived") return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="program-ticket__more" aria-label={`Change ${price.label}`} disabled={change.pending || archive.pending}>
          <Icon name="more" {...icon} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="sale-menu">
          <DropdownMenuItem onClick={() => void toggle()}>
            <Icon name="products" {...icon} />
            {price.available ? "Take off sale" : "Put on sale"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="menu__item--critical" onClick={() => setConfirming(true)}>
            <Icon name="visibility" {...icon} />
            Archive price…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirming}
        tone="critical"
        title={`Archive ${price.label}?`}
        confirmLabel="Archive price"
        pendingLabel="Archiving…"
        pending={archive.pending}
        onConfirm={() => void archiveNow()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
