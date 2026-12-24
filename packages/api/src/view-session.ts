import { VIEW_FRAME_PATH } from "./view-frame.ts";
import { VIEW_APP, type ViewAppCall } from "./view-kit.ts";
import { viewWorkerSource } from "./view-runtime.ts";

export type ViewValue = string | number | boolean | null | undefined | ["f", string] | ["n", ViewTree] | ["a", ViewValue[]] | ["o", Record<string, ViewValue>];
export interface ViewNode {
  t?: string;
  kit?: string;
  k?: string;
  p?: Record<string, ViewValue>;
  c: ViewTree[];
}
export type ViewTree = string | null | ViewNode | ViewTree[];

export type ViewCalls = Partial<Record<ViewAppCall, (...args: never[]) => Promise<boolean>>>;
export type ViewHandler = (...args: unknown[]) => Promise<boolean | undefined>;

interface Snapshot {
  tree: ViewTree;
  ready: boolean;
  problem: string | null;
}

export interface ViewSession {
  subscribe: (listener: () => void) => () => void;
  snapshot: () => Snapshot;
  show: (data: Record<string, unknown>, app: ViewCalls) => void;
  handler: (id: string) => ViewHandler;
  send: (id: string, args: unknown[], event?: number) => { handled: Promise<void>; settled: Promise<boolean | undefined> };
}

const ANSWERS_WITHIN_MS = 5000;
const EMPTY: Snapshot = { tree: null, ready: false, problem: null };

let frame: Promise<Window> | null = null;

export function openViewFrame(): Promise<Window> {
  frame ??= new Promise<Window>((ready, fail) => {
    const element = document.createElement("iframe");
    element.sandbox.add("allow-scripts");
    element.src = VIEW_FRAME_PATH;
    element.title = "Views";
    element.hidden = true;
    element.setAttribute("aria-hidden", "true");
    const giveUp = () => {
      frame = null;
      element.remove();
      fail(new Error("The part that runs screens did not load."));
    };
    element.onload = () => (element.contentWindow ? ready(element.contentWindow) : giveUp());
    element.onerror = giveUp;
    document.body.append(element);
  });
  return frame;
}

const problemOf = (error: unknown) => (error instanceof Error ? error.message : "The code stopped.");
const isAppCall = (name: unknown): name is ViewAppCall => VIEW_APP.some((known) => known === name);
let sessions = 0;

export function createViewSession({ load, onBroke }: { load: () => Promise<string>; onBroke: (problem: string) => void }): ViewSession {
  const listeners = new Set<() => void>();
  const handlers = new Map<string, ViewHandler>();
  const waiting = new Map<number, { handled: () => void; settled: (value: boolean | undefined) => void }>();
  let current = EMPTY;
  let given: { data: Record<string, unknown>; app: ViewCalls } | null = null;
  let port: MessagePort | null = null;
  let stop: (() => void) | null = null;
  let guard: ReturnType<typeof setTimeout> | undefined;
  let calls = 0;

  function set(next: Snapshot) {
    current = next;
    for (const listener of listeners) listener();
  }
  function end() {
    clearTimeout(guard);
    guard = undefined;
    stop?.();
    stop = null;
    port = null;
    for (const { handled, settled } of waiting.values()) {
      handled();
      settled(undefined);
    }
    waiting.clear();
  }
  function fail(problem: string) {
    end();
    set({ ...current, problem });
  }
  // WHY: Code that never ends answers nothing, so silence ends it.
  const expectAnswer = () => {
    guard ??= setTimeout(() => fail("The screen stopped answering."), ANSWERS_WITHIN_MS);
  };
  const answered = () => {
    clearTimeout(guard);
    guard = undefined;
  };

  async function runApp(from: MessagePort, { id, name, args }: { id: number; name: unknown; args: unknown }) {
    const run = isAppCall(name) ? given?.app[name] : undefined;
    const value = run && Array.isArray(args) ? await Promise.resolve(run(...(args as never[]))).catch(() => false) : false;
    from.postMessage({ kind: "answer", id, value });
  }

  function receive(from: MessagePort, message: Record<string, unknown>) {
    if (from !== port) return;
    const call = typeof message.id === "number" ? waiting.get(message.id) : undefined;
    switch (message.kind) {
      case "tree":
        answered();
        return set({ tree: message.tree as ViewTree, ready: true, problem: null });
      case "failed":
        return fail(String(message.problem));
      case "handled":
        answered();
        return call?.handled();
      case "broke":
      case "settled":
        waiting.delete(message.id as number);
        call?.settled(typeof message.value === "boolean" ? message.value : undefined);
        if (message.kind === "broke") onBroke(String(message.problem));
        return;
      case "app":
        void runApp(from, message as { id: number; name: unknown; args: unknown });
        return;
      default:
        return;
    }
  }

  async function start() {
    let live = true;
    const id = (sessions += 1);
    stop = () => {
      live = false;
    };
    try {
      const [target, code] = await Promise.all([openViewFrame(), load()]);
      if (!live) return;
      const { port1, port2 } = new MessageChannel();
      const listen = ({ source, data }: MessageEvent<{ id?: number; problem?: string }>) => {
        if (source === target && data?.id === id) fail(String(data.problem));
      };
      window.addEventListener("message", listen);
      stop = () => {
        window.removeEventListener("message", listen);
        port1.close();
        target.postMessage({ id }, "*");
      };
      port = port1;
      port1.onmessage = ({ data }: MessageEvent<Record<string, unknown>>) => receive(port1, data);
      // WHY: The frame has no origin to name here. Only the code of the view goes in, and its data goes through the port.
      target.postMessage({ id, code: viewWorkerSource(code) }, "*", [port2]);
      if (given) {
        expectAnswer();
        port1.postMessage({ kind: "data", data: given.data });
      }
    } catch (error) {
      if (live) fail(problemOf(error));
    }
  }

  const send: ViewSession["send"] = (handler, args, event) => {
    const to = port;
    if (!to) return { handled: Promise.resolve(), settled: Promise.resolve(undefined) };
    const id = (calls += 1);
    let handled = () => {};
    let settled: (value: boolean | undefined) => void = () => {};
    const answer = { handled: new Promise<void>((done) => (handled = done)), settled: new Promise<boolean | undefined>((done) => (settled = done)) };
    waiting.set(id, { handled, settled });
    expectAnswer();
    to.postMessage({ kind: "call", id, handler, args, event });
    return answer;
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1 && !stop) void start();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        end();
        current = EMPTY;
      };
    },
    snapshot: () => current,
    show(data, app) {
      const isNew = given?.data !== data;
      given = { data, app };
      if (!isNew || !port) return;
      expectAnswer();
      port.postMessage({ kind: "data", data });
    },
    send,
    handler(id) {
      const known = handlers.get(id);
      if (known) return known;
      const run: ViewHandler = (...args) => send(id, args).settled;
      handlers.set(id, run);
      return run;
    },
  };
}
