import { describe, expect, test } from "bun:test";
import { runInThisContext } from "node:vm";
import { VIEW_FRAME_PATH, VIEW_HOOKS, viewFrameHeaders } from "@flowfokus/api";
import { viewWorkerSource } from "../../../../../packages/api/src/view-runtime";
import type { ViewNode, ViewTree } from "@flowfokus/api/view-session";
import { createViewDrawer } from "@flowfokus/api/view-tree";
import type { ViewSession } from "@flowfokus/api/view-session";

type Message = { kind: string; tree: ViewNode; id: number; name: string; args: unknown[]; problem: string; value?: boolean };

const wait = () => new Promise((done) => setTimeout(done, 5));

function run(body: string) {
  const sent: Message[] = [];
  const port = { postMessage: (message: Message) => sent.push(message), onmessage: null as unknown as (event: { data: unknown }) => void };
  const self = { onmessage: null as unknown as (event: { ports: unknown[] }) => void };
  const code = `(function (h, Fragment, require) { const { Button, ${VIEW_HOOKS.join(", ")} } = require("flowfokus"); return (${body}) })`;
  (runInThisContext(`(function (self) {${viewWorkerSource(code)}})`) as (scope: typeof self) => void)(self);
  self.onmessage({ ports: [port] });
  const tell = (data: unknown) => port.onmessage({ data });
  return {
    sent,
    show: (data: object) => tell({ kind: "data", data }),
    call: (handler: string, args: unknown[] = [], event?: number) => tell({ kind: "call", id: 1, handler, args, event }),
    answer: (id: number, value: boolean) => tell({ kind: "answer", id, value }),
    tree: () => sent.filter(({ kind }) => kind === "tree").at(-1)!.tree,
  };
}

function handlersIn(tree: ViewTree): string[] {
  if (Array.isArray(tree)) return tree.flatMap(handlersIn);
  if (typeof tree === "string" || tree === null) return [];
  return [...Object.values(tree.p ?? {}).flatMap((value) => (Array.isArray(value) && value[0] === "f" ? [value[1]] : [])), ...tree.c.flatMap(handlersIn)];
}

describe("the worker of a view", () => {
  test("keeps state between draws, and by key when the order changes", () => {
    const view = run(`({ entries }) => {
      const Row = ({ id }) => { const [n, add] = useState(0); return h("button", { onClick: () => add((now) => now + 1) }, id + n) };
      return h("div", null, entries.map((id) => h(Row, { key: id, id })));
    }`);
    view.show({ entries: ["a", "b"] });
    view.call(handlersIn(view.tree())[1]!);
    expect(JSON.stringify(view.tree())).toContain('"b1"');
    view.show({ entries: ["b", "a"] });
    expect(JSON.stringify(view.tree())).toMatch(/"b1".*"a0"/);
  });

  test("answers a call when it is handled, and again when the change is done", async () => {
    const view = run(`({ app }) => h(Button, { onClick: () => app.run({ id: "1" }, "rent") }, "Rent")`);
    view.show({});
    view.call(handlersIn(view.tree())[0]!);
    expect(view.sent.at(-1)).toEqual({ kind: "handled", id: 1 } as never);
    expect(view.sent.at(-2)).toMatchObject({ kind: "app", name: "run", args: [{ id: "1" }, "rent"] });
    view.answer(1, true);
    await wait();
    expect(view.sent.at(-1)).toMatchObject({ kind: "settled", value: true });
  });

  test("stops an event at the part that stopped it", () => {
    const view = run(`() => { const [said, say] = useState("nothing"); return h("div", { onClick: () => say("outer") }, h("button", { onClick: (event) => { event.stopPropagation(); say("inner") } }), said) }`);
    view.show({});
    const [outer, inner] = handlersIn(view.tree());
    view.call(inner!, [{ event: true }], 7);
    view.call(outer!, [{ event: true }], 7);
    expect(JSON.stringify(view.tree())).toContain("inner");
  });

  test("says why it cannot draw", () => {
    const crash = run("({ entries }) => entries[0].name");
    crash.show({ entries: [] });
    expect(crash.sent.at(-1)).toMatchObject({ kind: "failed" });
    const loop = run("() => { const [n, set] = useState(0); set(n + 1); return n }");
    loop.show({});
    expect(loop.sent.at(-1)!.problem).toContain("again and again");
  });
});

describe("what a view may draw", () => {
  const session = { send: () => ({ handled: Promise.resolve(), settled: Promise.resolve(undefined) }), handler: () => () => Promise.resolve(undefined) } as unknown as ViewSession;
  const createElement = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props, children });
  const draw = createViewDrawer({ createElement, Fragment: "fragment", useState: (<T,>(start: T) => [start, () => {}]) as never }, { Button: "kit-button" }, session);
  const drawn = (tree: ViewTree) => draw(tree) as { type: unknown; props: Record<string, unknown> } | null;

  test("leaves out tags and props that could reach out of it", () => {
    for (const t of ["script", "iframe", "img", "form", "style", "link", "SCRIPT"]) expect(drawn({ t, c: [] })).toBeNull();
    expect(drawn({ kit: "constructor", c: [] })).toBeNull();
    const props = drawn({ t: "div", c: [], p: { dangerouslySetInnerHTML: ["o", { __html: "x" }], href: "javascript:1", id: "x", ref: "x", onClick: "alert(1)", title: "ok", className: "a", style: ["o", { color: "red", background: "url(https://example.com)" }] } })!.props;
    expect(props).toEqual({ title: "ok", className: "v-a", style: { color: "red" }, key: undefined });
    expect(drawn({ t: "input", c: [], p: { type: "password" } })!.props.type).toBe("text");
    expect(drawn({ kit: "Button", c: [], p: { variant: "primary", formAction: "/x" } })!.props).toEqual({ variant: "primary", key: undefined });
  });
});

test("the frame of the views has no network and no origin", () => {
  const policy = viewFrameHeaders("abc")["Content-Security-Policy"];
  expect(VIEW_FRAME_PATH).toBe("/view-frame");
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("sandbox allow-scripts");
  expect(policy).not.toContain("unsafe-eval");
  expect(policy).not.toContain("allow-same-origin");
});
