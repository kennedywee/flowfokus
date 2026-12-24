import { VIEW_APP, VIEW_KIT, VIEW_MODULE } from "./view-kit.ts";

const MAX_DRAWS = 25;

// WHY: This runs inside the worker of a view, where no module can load, so it is one text. It keeps the state of the components, and sends the portal a description of what to draw.
const RUNTIME = `"use strict";
const node = Symbol("node");
const Fragment = Symbol("fragment");
const h = (type, props, ...children) => ({ [node]: true, type, props: props ?? {}, children });

let port;
let input;
let View;
let tree = null;
let current = null;
let dirty = false;
let waiting = false;
let stopped = null;
let calls = 0;
let handlers = new Map();
const instances = new Map();
const asked = new Map();
const carried = new Map();
const dataTransfer = {
  dropEffect: "none",
  effectAllowed: "all",
  setData: (kind, text) => void carried.set(kind, String(text)),
  getData: (kind) => carried.get(kind) ?? "",
};

const say = (message) => port.postMessage(message);
const reasonOf = (error) => String(error?.message ?? error);

function slot(start) {
  if (!current) throw new Error("A hook works only while a component draws");
  const { slots } = current;
  const index = current.next++;
  if (index >= slots.length) slots.push(start());
  return slots[index];
}
const isSame = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => Object.is(item, b[index]));
function change(held, value) {
  if (Object.is(held.value, value)) return;
  held.value = value;
  dirty = true;
  if (waiting || current) return;
  waiting = true;
  queueMicrotask(() => {
    waiting = false;
    flushChange();
  });
}
function useReducer(reduce, start, prepare) {
  const held = slot(() => {
    const own = { value: prepare ? prepare(start) : start };
    own.send = (action) => change(own, own.reduce(own.value, action));
    return own;
  });
  held.reduce = reduce;
  return [held.value, held.send];
}
const useState = (start) =>
  useReducer((value, next) => (typeof next === "function" ? next(value) : next), start, (given) => (typeof given === "function" ? given() : given));
function useMemo(make, needs) {
  const held = slot(() => ({}));
  if (!isSame(held.needs, needs)) {
    held.value = make();
    held.needs = needs;
  }
  return held.value;
}
const useCallback = (run, needs) => useMemo(() => run, needs);

function encode(value, path) {
  if (value === null || value === undefined || typeof value === "boolean" || typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "function") {
    handlers.set(path, value);
    return ["f", path];
  }
  if (value[node]) return ["n", draw(value, path)];
  if (Array.isArray(value)) return ["a", value.map((item, index) => encode(item, path + "." + (item?.props?.key ?? index)))];
  if (typeof value !== "object") return undefined;
  return ["o", Object.fromEntries(Object.entries(value).map(([name, item]) => [name, encode(item, path + "." + name)]))];
}

function drawComponent({ type, props, children }, path) {
  const name = type.name || "Part";
  const place = path + ":" + name;
  let own = instances.get(place);
  if (!own) instances.set(place, (own = { slots: [] }));
  own.drawn = true;
  const before = current;
  current = own;
  own.next = 0;
  let made;
  try {
    const { key, ...given } = props;
    made = type(children.length === 0 ? given : { ...given, children: children.length === 1 ? children[0] : children });
  } finally {
    current = before;
  }
  return { k: String(props.key ?? "") + ":" + name, c: [draw(made, place)] };
}

function draw(item, path) {
  if (item === null || item === undefined || typeof item === "boolean") return null;
  if (typeof item === "string" || typeof item === "number") return String(item);
  if (Array.isArray(item)) return item.map((child, index) => draw(child, path + "/" + (child?.props?.key ?? index)));
  if (!item[node]) throw new Error("A plain object cannot be shown. Show one of its values");
  const { type, props, children } = item;
  if (typeof type === "function") return drawComponent(item, path);
  if (type === undefined) throw new Error("A component is used that does not exist");
  const { key, children: given, ...others } = props;
  const inside = (children.length > 0 ? children : given === undefined ? [] : [given]).map((child, index) => draw(child, path + "/" + (child?.props?.key ?? index)));
  const k = key === undefined ? undefined : String(key);
  if (type === Fragment) return { k, c: inside };
  const p = Object.fromEntries(Object.entries(others).map(([name, value]) => [name, encode(value, path + "@" + name)]));
  return { ...(typeof type === "string" ? { t: type } : { kit: type.kit }), k, p, c: inside };
}

function flush() {
  if (!input) return;
  try {
    let left = ${MAX_DRAWS};
    do {
      if (left-- === 0) throw new Error("The screen changes its state again and again while it draws");
      dirty = false;
      handlers = new Map();
      for (const own of instances.values()) own.drawn = false;
      tree = draw(h(View, input), "");
    } while (dirty);
    for (const [place, own] of instances) if (!own.drawn) instances.delete(place);
    say({ kind: "tree", tree });
  } catch (error) {
    say({ kind: "failed", problem: reasonOf(error) });
  }
}
const flushChange = () => dirty && flush();

const readArg = (arg, event) => {
  if (!arg?.event) return arg;
  const target = { value: arg.value, checked: arg.checked };
  return { ...arg, target, currentTarget: target, dataTransfer, preventDefault() {}, stopPropagation() { stopped = event; } };
};

function call({ id, handler, args, event }) {
  const run = handlers.get(handler);
  const done = (value) => {
    flushChange();
    say({ kind: "settled", id, value: typeof value === "boolean" ? value : undefined });
  };
  const broke = (error) => {
    flushChange();
    say({ kind: "broke", id, problem: reasonOf(error) });
  };
  try {
    const result = !run || (event !== undefined && event === stopped) ? undefined : run(...args.map((arg) => readArg(arg, event)));
    flushChange();
    say({ kind: "handled", id });
    Promise.resolve(result).then(done, broke);
  } catch (error) {
    say({ kind: "handled", id });
    broke(error);
  }
}

const app = Object.fromEntries(${JSON.stringify(VIEW_APP)}.map((name) => [name, (...args) => new Promise((settle) => {
  calls += 1;
  say({ kind: "app", id: calls, name, args });
  asked.set(calls, settle);
})]));

function receive({ data }) {
  if (data.kind === "data") {
    input = { ...data.data, app };
    flush();
  } else if (data.kind === "call") call(data);
  else if (data.kind === "answer") {
    asked.get(data.id)?.(data.value);
    asked.delete(data.id);
  }
}

self.onmessage = ({ ports }) => {
  self.onmessage = null;
  port = ports[0];
  const parts = Object.fromEntries(${JSON.stringify(Object.keys(VIEW_KIT))}.map((kit) => [kit, { kit }]));
  const known = { Fragment, useState, useReducer, useMemo, useCallback, ...parts };
  try {
    View = make(h, Fragment, (name) => {
      if (name !== ${JSON.stringify(VIEW_MODULE)}) throw new Error("There is no " + name);
      return known;
    });
    port.onmessage = receive;
  } catch (error) {
    say({ kind: "failed", problem: reasonOf(error) });
  }
};
`;

export const viewWorkerSource = (code: string) => `${RUNTIME}const make = ${code};\n`;
