import type { Schemas } from "@flowfokus/api";

export type Graph = Schemas["AutomationGraph"];
export type Node = Schemas["AutomationNode"];
export type StepNode = Exclude<Node, { kind: "trigger" }>;
export type StepKind = StepNode["kind"];
export type Trigger = Schemas["AutomationTrigger"];
export type TriggerType = Trigger["type"];
type Branch = "yes" | "no";
export interface Spot {
  from: string;
  branch?: Branch;
}

export const MAX_STEPS = 30;

export const triggerOf = ({ nodes }: Graph): Trigger => {
  const found = nodes.find((node) => node.kind === "trigger");
  return found?.kind === "trigger" ? found.settings : { type: "member.created" };
};

const lineAt = ({ edges }: Graph, { from, branch }: Spot) => edges.find((edge) => edge.from === from && edge.branch === branch);

const line = ({ from, branch }: Spot, to: string): Graph["edges"][number] => (branch ? { from, to, branch } : { from, to });

export function newStep(kind: StepKind, trigger: Trigger): StepNode {
  const id = `step-${crypto.randomUUID().slice(0, 8)}`;
  switch (kind) {
    case "condition":
      return { id, kind, settings: { check: trigger.type === "membership.ending" ? "membership_renewed" : "has_booking" } };
    case "send_email":
      return { id, kind, settings: { category: trigger.type === "member.birthday" ? "marketing" : "service", subject: "", body: "" } };
    case "wait":
      return { id, kind, settings: { days: 1 } };
    case "add_entry":
      return { id, kind, settings: { object_id: null, adds: [] } };
  }
}

export function addStep(graph: Graph, spot: Spot, step: StepNode): Graph {
  const old = lineAt(graph, spot);
  const after: Spot = step.kind === "condition" ? { from: step.id, branch: "yes" } : { from: step.id };
  return {
    nodes: [...graph.nodes, step],
    edges: [...graph.edges.filter((edge) => edge !== old), line(spot, step.id), ...(old ? [line(after, old.to)] : [])],
  };
}

function stepsFrom(graph: Graph, id: string | undefined): Set<string> {
  const found = new Set(id === undefined ? [] : [id]);
  for (const current of found) for (const { from, to } of graph.edges) if (from === current) found.add(to);
  return found;
}

export function lostSteps(graph: Graph, id: string): number {
  const yes = lineAt(graph, { from: id, branch: "yes" });
  return yes ? stepsFrom(graph, lineAt(graph, { from: id, branch: "no" })?.to).size : 0;
}

export function removeStep(graph: Graph, id: string): Graph {
  const before = graph.edges.find(({ to }) => to === id);
  const next = graph.edges.filter(({ from }) => from === id);
  const kept = next.find(({ branch }) => branch !== "no") ?? next[0];
  const lost = new Set([id, ...next.filter((edge) => edge !== kept).flatMap(({ to }) => [...stepsFrom(graph, to)])]);
  const edges = graph.edges.filter((edge) => edge !== before && !lost.has(edge.from) && !lost.has(edge.to));
  return {
    nodes: graph.nodes.filter((node) => !lost.has(node.id)),
    edges: before && kept ? [...edges, line(before, kept.to)] : edges,
  };
}

const onlyMarketing = (node: Node): Node =>
  node.kind === "send_email" ? { ...node, settings: { ...node.settings, category: "marketing" } } : node;

export function changeNode(graph: Graph, next: Node): Graph {
  const nodes = graph.nodes.map((node) => (node.id === next.id ? next : node));
  const isBirthday = next.kind === "trigger" && next.settings.type === "member.birthday";
  return { ...graph, nodes: isBirthday ? nodes.map(onlyMarketing) : nodes };
}

export function newTrigger(type: TriggerType, before: Trigger): Trigger {
  const time = "time" in before ? before.time : "09:00";
  switch (type) {
    case "member.created":
      return { type };
    case "member.birthday":
      return { type, time };
    case "membership.ending":
      return { type, time, days: 7 };
    case "session.upcoming":
      return { type, time, days: 1 };
  }
}

export const TRIGGER_LABEL: Record<TriggerType, string> = {
  "member.created": "Member joins",
  "member.birthday": "Member's birthday",
  "membership.ending": "Membership is ending",
  "session.upcoming": "Session is coming up",
};
export const STEP_LABEL: Record<StepKind, string> = {
  send_email: "Send an email",
  wait: "Wait",
  condition: "Check yes or no",
  add_entry: "Add an entry",
};
export const CHECK_LABEL: Record<Schemas["AutomationConditionNode"]["settings"]["check"], string> = {
  membership_renewed: "Has the member renewed?",
  has_booking: "Has the member booked?",
};

const TEXT_LABEL = {
  member_name: "Member name",
  business_name: "Business name",
  end_date: "End date",
  program_name: "Program name",
  session_date: "Session date",
  session_time: "Session time",
} as const;
type TextName = keyof typeof TEXT_LABEL;
const TEXTS: Record<TriggerType, TextName[]> = {
  "member.created": [],
  "member.birthday": [],
  "membership.ending": ["end_date"],
  "session.upcoming": ["program_name", "session_date", "session_time"],
};

export const textOptions = ({ type }: Trigger) =>
  (["member_name", "business_name", ...TEXTS[type]] as TextName[]).map((name) => ({ value: `{${name}}`, label: TEXT_LABEL[name] }));

const SAMPLE: Record<Exclude<TextName, "business_name">, string> = {
  member_name: "Aina Rahman",
  end_date: "31 Dec 2026",
  program_name: "Boxing basics",
  session_date: "20 Dec 2026",
  session_time: "18:00",
};

export const sampleText = (text: string, business: string) =>
  text.replace(/\{([a-z_]+)\}/g, (whole, name: string) => (name === "business_name" ? business : name in SAMPLE ? SAMPLE[name as keyof typeof SAMPLE] : whole));

export function readDays(text: string, min: number, max: number): number | null {
  const count = Number(text);
  return text.trim() && Number.isInteger(count) && count >= min && count <= max ? count : null;
}

const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;

export function describeTrigger(trigger: Trigger): string {
  if (trigger.type === "member.created") return "Right away";
  if (trigger.type === "member.birthday") return `At ${trigger.time}`;
  return trigger.days === 0 ? `On the day, at ${trigger.time}` : `${days(trigger.days)} before, at ${trigger.time}`;
}

export function describeNode(node: Node, objects: readonly Pick<Schemas["ObjectDefinition"], "id" | "name">[]): { title: string; detail: string } {
  switch (node.kind) {
    case "trigger":
      return { title: TRIGGER_LABEL[node.settings.type], detail: describeTrigger(node.settings) };
    case "condition":
      return { title: CHECK_LABEL[node.settings.check], detail: "Yes or no" };
    case "send_email":
      return { title: STEP_LABEL.send_email, detail: node.settings.subject.trim() || "No subject" };
    case "wait":
      return { title: STEP_LABEL.wait, detail: days(node.settings.days) };
    case "add_entry":
      return { title: STEP_LABEL.add_entry, detail: objects.find(({ id }) => id === node.settings.object_id)?.name ?? (node.settings.object_id ? "Metaobject" : "No metaobject") };
  }
}

export const NODE_WIDTH = 224;
export const NODE_HEIGHT = 56;
const GAP_X = 24;
const GAP_Y = 48;
const FORK_Y = 88;
const END_Y = 28;
const FORK_AT = 20;

export interface Layout {
  width: number;
  height: number;
  items: ({ kind: "node"; node: Node; x: number; y: number } | { kind: "add"; spot: Spot; after: Node; x: number; y: number })[];
  lines: string[];
  tags: { branch: Branch; x: number; y: number }[];
}

export function layoutGraph(graph: Graph): Layout {
  const layout: Layout = { width: 0, height: 0, items: [], lines: [], tags: [] };
  const childAt = (spot: Spot) => graph.nodes.find(({ id }) => id === lineAt(graph, spot)?.to);
  const widthOf = (node: Node | undefined): number => {
    if (!node) return NODE_WIDTH;
    if (node.kind !== "condition") return widthOf(childAt({ from: node.id }));
    const [yes, no] = (["yes", "no"] as const).map((branch) => widthOf(childAt({ from: node.id, branch })));
    return yes! + GAP_X + no!;
  };
  const place = (node: Node, left: number, y: number) => {
    const width = widthOf(node);
    const x = left + width / 2;
    layout.items.push({ kind: "node", node, x, y });
    const bottom = y + NODE_HEIGHT;
    const follow = (spot: Spot, childLeft: number, at: number, gap: number) => {
      const child = childAt(spot);
      const childX = childLeft + widthOf(child) / 2;
      const addY = bottom + gap - GAP_Y / 2;
      layout.items.push({ kind: "add", spot, after: node, x: childX, y: child ? addY : bottom + gap - GAP_Y + END_Y });
      const end = child ? bottom + gap : bottom + gap - GAP_Y + END_Y;
      layout.lines.push(at === childX ? `M${at} ${bottom}V${end}` : `M${at} ${bottom}V${bottom + FORK_AT}H${childX}V${end}`);
      layout.height = Math.max(layout.height, end + END_Y);
      if (child) place(child, childLeft, bottom + gap);
      return childX;
    };
    if (node.kind !== "condition") {
      follow({ from: node.id }, left, x, GAP_Y);
      return;
    }
    let childLeft = left;
    for (const branch of ["yes", "no"] as const) {
      const spot = { from: node.id, branch };
      const childX = follow(spot, childLeft, x, FORK_Y);
      layout.tags.push({ branch, x: (x + childX) / 2, y: bottom + FORK_AT });
      childLeft += widthOf(childAt(spot)) + GAP_X;
    }
  };
  const trigger = graph.nodes.find(({ kind }) => kind === "trigger");
  if (trigger) {
    layout.width = widthOf(trigger);
    place(trigger, 0, 0);
  }
  return layout;
}
