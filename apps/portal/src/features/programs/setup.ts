import type { Schemas } from "@flowfokus/api";
import { pricesOnSale } from "./facts";

export const SETUP_STEPS = ["sessions", "ticket", "publish"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export interface SetupState {
  sessions: boolean;
  ticket: boolean;
  published: boolean;
}

export function setupState(program: Pick<Schemas["ProgramDetail"], "occurrences" | "ticket" | "published">): SetupState {
  return {
    sessions: program.occurrences.length > 0,
    ticket: pricesOnSale(program).length > 0,
    published: program.published,
  };
}

export function setupComplete(state: SetupState): boolean {
  return state.sessions && state.ticket && state.published;
}

export function stepDone(state: SetupState, step: SetupStep): boolean {
  return step === "publish" ? state.published : state[step];
}

export function firstOpenStep(state: SetupState): SetupStep | undefined {
  return SETUP_STEPS.find((step) => !stepDone(state, step));
}

export function parseSetupStep(value: unknown): SetupStep | undefined {
  return SETUP_STEPS.find((step) => step === value);
}

export function reachableStep(requested: SetupStep | undefined, state: SetupState): SetupStep {
  const open = firstOpenStep(state) ?? SETUP_STEPS[SETUP_STEPS.length - 1]!;
  if (!requested) return open;
  return SETUP_STEPS.indexOf(requested) <= SETUP_STEPS.indexOf(open) ? requested : open;
}
