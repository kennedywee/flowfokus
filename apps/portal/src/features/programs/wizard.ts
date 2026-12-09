import type { Schemas } from "@flowfokus/api";
import { formatMoney, parseAmountToMinor } from "../../lib/format";
import { checkDraft, checkPlan, checkTicket, planSummary, type DraftErrors, type PlanErrors, type ProgramDraft, type TicketErrors } from "./facts";

type Kind = Schemas["ProgramKind"];

export const WIZARD_STEPS = ["kind", "details", "schedule", "ticket", "review"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export const WIZARD_STEP_LABEL: Record<WizardStep, string> = {
  kind: "Kind",
  details: "Details",
  schedule: "Schedule",
  ticket: "Ticket",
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

export interface TicketPlan {
  on: boolean;
  label: string;
  amount: string;
}

export interface WizardDraft {
  program: ProgramDraft;
  schedule: SchedulePlan;
  ticket: TicketPlan;
}

export type WizardErrors = DraftErrors & PlanErrors & TicketErrors;

export function parseWizardStep(value: unknown): WizardStep | undefined {
  return WIZARD_STEPS.find((step) => step === value);
}

export function stepErrors(step: WizardStep, draft: WizardDraft, currency: string): WizardErrors {
  if (step === "details") return checkDraft(draft.program);
  if (step === "schedule" && draft.schedule.on) return checkPlan(draft.schedule);
  if (step === "ticket" && draft.ticket.on) return checkTicket(draft.ticket.label, parseAmountToMinor(draft.ticket.amount, currency), currency);
  return {};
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

export function ticketSummary(ticket: TicketPlan, currency: string): string {
  const amountMinor = parseAmountToMinor(ticket.amount, currency);
  return amountMinor === null ? ticket.label.trim() : `${ticket.label.trim()} · ${formatMoney(amountMinor, currency)}`;
}

export function createdFacts(draft: WizardDraft, published: boolean): string {
  return [
    draft.schedule.on ? scheduleSummary(draft.schedule).count : null,
    draft.ticket.on ? `${draft.ticket.label.trim()} on sale` : null,
    published ? "Published" : "Staff only",
  ]
    .filter(Boolean)
    .join(" · ");
}
