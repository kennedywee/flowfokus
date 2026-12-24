import { formatMoney, type Schemas } from "@flowfokus/api";

type Message = Schemas["AssistantMessage"];

const STEP: Record<string, readonly [running: string, done: string]> = {
  open_page: ["Opening the page", "Opened the page"],
  open_app_page: ["Opening the page", "Opened the page"],
  draft_form: ["Filling in the form", "Filled in the form"],
  draft_metaobject: ["Filling in the metaobject", "Filled in the metaobject"],
  draft_product: ["Filling in the product", "Filled in the product"],
  draft_program: ["Filling in the program", "Filled in the program"],
  open_record: ["Opening the record", "Opened the record"],
  read_records: ["Reading the records", "Read the records"],
  total_records: ["Adding up the records", "Added up the records"],
  describe_action: ["Checking what the change needs", "Checked what the change needs"],
  propose_change: ["Preparing the change", "Prepared the change"],
  inspect_workspace: ["Reading the objects", "Read the objects"],
  list_blueprints: ["Reading the blueprints", "Read the blueprints"],
  get_blueprint: ["Reading a blueprint", "Read a blueprint"],
  list_apps: ["Reading the apps", "Read the apps"],
  get_app: ["Reading the app", "Read the app"],
  check_manifest: ["Checking the design", "Checked the design"],
  try_action: ["Trying an action", "Tried an action"],
  try_screen: ["Trying a screen", "Tried a screen"],
  try_decision: ["Trying a check", "Tried a check"],
  get_shape: ["Looking at your business", "Looked at your business"],
  start_shape: ["Shaping your business", "Shaped your business"],
  change_shape: ["Changing your business", "Changed your business"],
  read_view_guide: ["Getting ready to design", "Got ready to design"],
  read_view: ["Reading the screen", "Read the screen"],
  try_view: ["Trying the screen", "Tried the screen"],
  create_app_draft: ["Saving a new draft", "Saved a new draft"],
  save_app_draft: ["Saving the draft", "Saved the draft"],
};
const OTHER_STEP = ["Using a tool", "Used a tool"] as const;

export function stepText({ tool, state }: Pick<Message, "tool" | "state">): string {
  const [running, done] = (tool && STEP[tool]) || OTHER_STEP;
  if (state === "failed") return `${running} did not work`;
  return state === "running" ? `${running}…` : done;
}

type Step = Pick<Message, "kind" | "tool" | "state" | "change">;

function isTriedAgain(messages: readonly Step[], index: number): boolean {
  const later = messages.slice(index + 1);
  const end = later.findIndex(({ kind }) => kind === "person");
  return (end < 0 ? later : later.slice(0, end)).some(({ kind, tool }) => kind === "step" && tool === messages[index]?.tool);
}

export const withoutRepeatedSteps = <Shown extends Step>(messages: readonly Shown[]): Shown[] =>
  messages
    .filter((message, index) => message.state !== "failed" || message.kind !== "step" || message.change || !isTriedAgain(messages, index))
    .filter((message, index, shown) => {
      const next = shown[index + 1];
      const repeats = message.kind === "step" && !message.change && next?.kind === "step" && message.tool === next.tool;
      return !repeats || next.state === "failed";
    });

const DESTINATION: Record<string, string> = {
  app: "Open the app draft",
  new_form: "Open the form draft",
  new_metaobject: "Open the metaobject draft",
  new_product: "Open the product draft",
  new_program: "Open the program draft",
};

export const destinationText = (page: string | undefined): string | null => (page && DESTINATION[page]) || null;

const CHANGE_STATE: Record<string, string> = { running: "Working…", done: "Done", failed: "Not done", dismissed: "Dismissed" };

export const changeStateText = (state: string): string | null => CHANGE_STATE[state] ?? null;

const PROBLEM: Record<string, string> = {
  stopped: "Stopped",
  budget_spent: "Your business used its assistant budget for this month",
  too_long: "The assistant took too many steps. Ask for a smaller change",
  failed: "The assistant did not finish. Send your message again",
};

export const problemText = (problem: string): string => PROBLEM[problem] ?? PROBLEM.failed!;

export const budgetText = ({ spent_usd_minor: spent, limit_usd_minor: limit }: Schemas["AssistantBudget"]): string =>
  `${formatMoney(Math.min(spent, limit), "USD")} of ${formatMoney(limit, "USD")} this month`;
