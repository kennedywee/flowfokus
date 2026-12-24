import { describe, expect, test } from "bun:test";
import { addStep, changeNode, describeNode, type Graph, layoutGraph, lostSteps, newStep, newTrigger, NODE_WIDTH, readDays, removeStep, sampleText, type StepNode, textOptions } from "./graph";

const START: Graph = { nodes: [{ id: "t", kind: "trigger", settings: { type: "member.created" } }], edges: [] };
const wait = (id: string): StepNode => ({ id, kind: "wait", settings: { days: 1 } });
const check: StepNode = { id: "check", kind: "condition", settings: { check: "has_booking" } };
const linesOf = ({ edges }: Graph) => edges.map(({ from, to, branch }) => `${from}${branch ? ` ${branch}` : ""} > ${to}`).sort();

const forked = [
  [{ from: "t" }, wait("a")],
  [{ from: "t" }, check],
  [{ from: "check", branch: "no" }, wait("b")],
  [{ from: "b" }, wait("c")],
].reduce((graph, [spot, step]) => addStep(graph, spot as { from: string; branch?: "yes" | "no" }, step as StepNode), START);

describe("the steps of an automation", () => {
  test("a new step goes on the line, and what followed goes on after it", () => {
    expect(linesOf(addStep(addStep(START, { from: "t" }, wait("a")), { from: "t" }, wait("b")))).toEqual(["b > a", "t > b"]);
  });

  test("steps after a new condition go under yes", () => {
    expect(linesOf(forked)).toEqual(["b > c", "check no > b", "check yes > a", "t > check"]);
  });

  test("a removed step joins the steps around it", () => {
    expect(linesOf(removeStep(forked, "b"))).toEqual(["check no > c", "check yes > a", "t > check"]);
    expect(linesOf(removeStep(forked, "a"))).toEqual(["b > c", "check no > b", "t > check"]);
  });

  test("a removed condition keeps yes, or no when that is all there is", () => {
    expect(lostSteps(forked, "check")).toBe(2);
    const kept = removeStep(forked, "check");
    expect(linesOf(kept)).toEqual(["t > a"]);
    expect(kept.nodes.map(({ id }) => id)).toEqual(["t", "a"]);
    const onlyNo = removeStep(forked, "a");
    expect(lostSteps(onlyNo, "check")).toBe(0);
    expect(linesOf(removeStep(onlyNo, "check"))).toEqual(["b > c", "t > b"]);
  });

  test("a birthday makes every email marketing", () => {
    const email = newStep("send_email", { type: "member.created" });
    const graph = addStep(START, { from: "t" }, email);
    const changed = changeNode(graph, { id: "t", kind: "trigger", settings: newTrigger("member.birthday", { type: "member.created" }) });
    expect(changed.nodes[0]).toMatchObject({ settings: { type: "member.birthday", time: "09:00" } });
    expect(changed.nodes[1]).toMatchObject({ settings: { category: "marketing" } });
  });
});

describe("the picture of an automation", () => {
  test("puts branches side by side without overlap, with a place to add at each end", () => {
    const { items, width, tags, lines } = layoutGraph(forked);
    const at = (id: string) => items.find((item) => item.kind === "node" && item.node.id === id)!;
    expect(width).toBe(NODE_WIDTH * 2 + 24);
    expect(at("t").x).toBe(width / 2);
    expect(at("b").x - at("a").x).toBeGreaterThanOrEqual(NODE_WIDTH);
    expect(at("b").y).toBe(at("a").y);
    expect(at("c").y).toBeGreaterThan(at("b").y);
    expect(items.filter(({ kind }) => kind === "add")).toHaveLength(6);
    expect(lines).toHaveLength(6);
    expect(tags.map(({ branch }) => branch)).toEqual(["yes", "no"]);
  });

  test("names each step", () => {
    expect(describeNode({ id: "x", kind: "trigger", settings: { type: "membership.ending", days: 1, time: "10:30" } }, [])).toEqual({
      title: "Membership is ending",
      detail: "1 day before, at 10:30",
    });
    expect(describeNode({ id: "x", kind: "add_entry", settings: { object_id: "kit", adds: [] } }, [{ id: "kit", name: "Kit" }]).detail).toBe("Kit");
  });
});

test("days are read only when they are whole and in range", () => {
  expect(["", " ", "0", "7", "60", "61", "-1", "1.5", "x"].map((text) => readDays(text, 0, 60))).toEqual([null, null, 0, 7, 60, null, null, null, null]);
});

test("an email shows sample facts and leaves unknown ones", () => {
  expect(textOptions({ type: "membership.ending", days: 7, time: "09:00" }).map(({ value }) => value)).toEqual(["{member_name}", "{business_name}", "{end_date}"]);
  expect(sampleText("{member_name}, {business_name}, {other}", "Chainsaw")).toBe("Aina Rahman, Chainsaw, {other}");
});
