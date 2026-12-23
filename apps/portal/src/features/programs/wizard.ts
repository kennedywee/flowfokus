import type { Schemas } from "@flowfokus/api";
import { formatMoney, parseAmountToMinor } from "../../lib/format";
import { createIdempotencyKey } from "../../lib/idempotency";
import { checkDraft, checkPlan, checkTicket, kindCapacity, planSummary, type DraftErrors, type PlanErrors, type ProgramDraft, type TicketErrors } from "./facts";

type Kind = Schemas["ProgramKind"];

export const WIZARD_STEPS = ["kind", "details", "schedule", "ticket", "review"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export const WIZARD_STEP_LABEL: Record<WizardStep, string> = {
  kind: "Kind",
  details: "Details",
  schedule: "Schedule",
  ticket: "Tickets",
  review: "Review",
};

export const WEEKS_FOR_KIND: Record<Kind, string> = { group_class: "4", event: "1", appointment: "4" };

export interface SchedulePlan {
  on: boolean;
  date: string;
  time: string;
  weeks: string;
  weekdays: number[];
}

export const MAX_TICKETS = 10;

export interface TicketRow {
  key: string;
  label: string;
  amount: string;
}

export interface TicketPlan {
  on: boolean;
  rows: TicketRow[];
}

export interface WizardDraft {
  program: ProgramDraft;
  schedule: SchedulePlan;
  ticket: TicketPlan;
}

export function newTicketRow(label = "", amount = ""): TicketRow {
  return { key: createIdempotencyKey(), label, amount };
}

export function fillWizard(blank: WizardDraft, draft: Schemas["AssistantProgramDraft"]): WizardDraft {
  const { name, kind, description, capacity, duration_minutes, schedule, tickets } = draft;
  return {
    program: {
      ...blank.program,
      name,
      kind,
      description: description ?? "",
      capacity: kindCapacity(kind, String(capacity)),
      duration: String(duration_minutes),
    },
    schedule: schedule
      ? { on: true, date: schedule.start_date, time: schedule.time, weeks: String(schedule.weeks), weekdays: schedule.weekdays }
      : { ...blank.schedule, on: false, weeks: WEEKS_FOR_KIND[kind] },
    ticket: tickets.length ? { on: true, rows: tickets.map((ticket) => newTicketRow(ticket.name, ticket.amount ?? "")) } : { ...blank.ticket, on: false },
  };
}

export type WizardErrors = DraftErrors & PlanErrors & TicketErrors;

export function parseWizardStep(value: unknown): WizardStep | undefined {
  return WIZARD_STEPS.find((step) => step === value);
}

export function stepErrors(step: WizardStep, draft: WizardDraft, currency: string): WizardErrors {
  if (step === "details") return checkDraft(draft.program);
  if (step === "schedule" && draft.schedule.on) return checkPlan(draft.schedule);
  if (step === "ticket" && draft.ticket.on) {
    const rows = ticketRowErrors(draft.ticket, currency);
    return { label: rows.find((row) => row.label)?.label, amount: rows.find((row) => row.amount)?.amount };
  }
  return {};
}

export function ticketRowErrors(ticket: TicketPlan, currency: string): TicketErrors[] {
  const names = ticket.rows.map((row) => row.label.trim().toLocaleLowerCase());
  return ticket.rows.map((row, index) => {
    const errors = checkTicket(row.label, parseAmountToMinor(row.amount, currency), currency);
    const name = names[index];
    if (!errors.label && name && names.indexOf(name) !== index) errors.label = "Use a name that no other ticket has.";
    return errors;
  });
}

export function hasErrors(errors: WizardErrors): boolean {
  return Object.values(errors).some(Boolean);
}

export function reachableStep(requested: WizardStep | undefined, draft: WizardDraft, currency: string): WizardStep {
  const target = requested ?? "kind";
  return WIZARD_STEPS.find((step) => step === target || hasErrors(stepErrors(step, draft, currency))) ?? "kind";
}

export function scheduleSummary(schedule: SchedulePlan): { count: string; detail: string } {
  return planSummary({ date: schedule.date, time: schedule.time, weeks: Number(schedule.weeks) || 1, weekdays: schedule.weekdays });
}

export function ticketText(row: TicketRow, currency: string): string {
  const amountMinor = parseAmountToMinor(row.amount, currency);
  return amountMinor === null ? row.label.trim() : `${row.label.trim()} · ${formatMoney(amountMinor, currency)}`;
}

export function ticketSummary(ticket: TicketPlan, currency: string): string {
  const [first] = ticket.rows;
  if (ticket.rows.length !== 1 || !first) return `${ticket.rows.length} tickets`;
  return ticketText(first, currency);
}

function ticketNames(ticket: TicketPlan): string {
  const names = ticket.rows.map((row) => row.label.trim());
  return names.length <= 2 ? names.join(" and ") : `${names.length} tickets`;
}

export function createdFacts(draft: WizardDraft, published: boolean): string {
  return [
    draft.schedule.on ? scheduleSummary(draft.schedule).count : null,
    draft.ticket.on ? `${ticketNames(draft.ticket)} on sale` : null,
    published ? "Published" : "Staff only",
  ]
    .filter(Boolean)
    .join(" · ");
}
