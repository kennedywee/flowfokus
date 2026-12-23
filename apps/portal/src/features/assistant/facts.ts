import { formatMoney, type Schemas } from "@flowfokus/api";

type Message = Schemas["AssistantMessage"];

const STEP: Record<string, readonly [running: string, done: string]> = {
  inspect_workspace: ["Reading the objects", "Read the objects"],
  list_blueprints: ["Reading the blueprints", "Read the blueprints"],
  list_apps: ["Reading the apps", "Read the apps"],
  get_app: ["Reading the app", "Read the app"],
  check_manifest: ["Checking the design", "Checked the design"],
  try_action: ["Trying an action", "Tried an action"],
  try_screen: ["Trying a screen", "Tried a screen"],
  create_app_draft: ["Saving a new draft", "Saved a new draft"],
  save_app_draft: ["Saving the draft", "Saved the draft"],
};
const OTHER_STEP = ["Using a tool", "Used a tool"] as const;

export function stepText({ tool, state }: Pick<Message, "tool" | "state">): string {
  const [running, done] = (tool && STEP[tool]) || OTHER_STEP;
  if (state === "failed") return `${running} did not work`;
  return state === "running" ? `${running}…` : done;
}

const PROBLEM: Record<string, string> = {
  stopped: "Stopped",
  budget_spent: "Your gym used its assistant budget for this month",
  too_long: "The assistant took too many steps. Ask for a smaller change",
  failed: "The assistant did not finish. Send your message again",
};

export const problemText = (problem: string): string => PROBLEM[problem] ?? PROBLEM.failed!;

export const budgetText = ({ spent_usd_minor: spent, limit_usd_minor: limit }: Schemas["AssistantBudget"]): string =>
  `${formatMoney(Math.min(spent, limit), "USD")} of ${formatMoney(limit, "USD")} this month`;
