import { isTagProp, isViewEvent, loadsFile, scopeClasses, VIEW_KIT, VIEW_SHARED_PROPS, VIEW_TAGS } from "./view-kit.ts";
import type { ViewNode, ViewSession, ViewTree, ViewValue } from "./view-session.ts";

type Props = Record<string, unknown>;
type Component = (props: Props) => unknown;
interface Renderer {
  createElement: (type: unknown, props: Props | null, ...children: unknown[]) => unknown;
  Fragment: unknown;
  useState: <T>(start: T) => [T, (next: T | ((now: T) => T)) => void];
}
interface Shown {
  target: EventTarget & { value?: unknown; checked?: unknown };
  currentTarget: Element;
  nativeEvent: object;
  type: string;
  preventDefault: () => void;
  dataTransfer?: DataTransfer;
}

const KEPT = ["type", "key", "code", "button", "buttons", "altKey", "ctrlKey", "metaKey", "shiftKey", "clientX", "clientY", "deltaX", "deltaY", "pointerType"] as const;
const FREQUENT = new Set(["pointermove", "mousemove", "touchmove", "dragover", "drag", "wheel", "scroll"]);
const TYPED = new Set(["input", "textarea", "select"]);
const PLAIN_INPUTS = new Set(["checkbox", "radio", "range", "number", "date", "time", "month", "week", "search", "tel", "email", "text"]);
const PAINT = new Set(["fill", "stroke"]);

const isNode = (tree: ViewTree): tree is ViewNode => typeof tree === "object" && tree !== null && !Array.isArray(tree);

function toArg(event: Shown): Props {
  const box = event.currentTarget.getBoundingClientRect();
  const source = event as unknown as Props;
  const kept = Object.fromEntries(KEPT.flatMap((name) => (source[name] === undefined ? [] : [[name, source[name]]])));
  const at = typeof kept.clientX === "number" && typeof kept.clientY === "number" ? { offsetX: kept.clientX - box.left, offsetY: kept.clientY - box.top } : {};
  return { ...kept, ...at, event: true, box: { width: box.width, height: box.height }, value: event.target.value, checked: event.target.checked };
}

function readStyle(value: ViewValue): Props | undefined {
  if (!Array.isArray(value) || value[0] !== "o") return undefined;
  return Object.fromEntries(Object.entries(value[1]).filter(([, item]) => (typeof item === "string" || typeof item === "number") && !loadsFile(item)));
}

// WHY: A view only describes what to draw. This decides what of it reaches the page, so it reads every tag and prop as if a stranger wrote it.
export function createViewDrawer({ createElement, Fragment, useState }: Renderer, kit: Readonly<Record<string, unknown>>, session: ViewSession): (tree: ViewTree) => unknown {
  const events = new WeakMap<object, number>();
  const busy = new Set<string>();
  let count = 0;

  function numberOf({ nativeEvent }: Shown): number {
    const known = events.get(nativeEvent);
    if (known !== undefined) return known;
    count += 1;
    events.set(nativeEvent, count);
    return count;
  }
  function tell(id: string, event: Shown) {
    if (event.type === "drop") event.preventDefault();
    if (event.type === "dragstart") event.dataTransfer?.setData("text/plain", "");
    const often = FREQUENT.has(event.type);
    if (often && busy.has(id)) return Promise.resolve();
    if (often) busy.add(id);
    const { handled } = session.send(id, [toArg(event)], numberOf(event));
    return often ? handled.finally(() => busy.delete(id)) : handled;
  }

  // WHY: What a person types shows at once. Waiting for the view would lose letters and move the cursor.
  function useTyped(): [Props | null, (typed: Props, handled: Promise<void>) => void] {
    const [typed, setTyped] = useState<Props | null>(null);
    return [
      typed,
      (next, handled) => {
        setTyped(next);
        void handled.then(() => setTyped((now) => (now === next ? null : now)));
      },
    ];
  }
  const KitInput: Component = ({ change, ...props }) => {
    const [typed, hold] = useTyped();
    const onChange = (value: unknown) => hold({ value }, session.send(String(change), [value]).handled);
    return createElement(kit.Input, { ...props, ...typed, onChange });
  };
  const TagInput: Component = ({ tag, change, inside, ...props }) => {
    const [typed, hold] = useTyped();
    const held = "checked" in props ? "checked" : "value";
    const onChange = (event: Shown) => hold({ [held]: event.target[held] }, tell(String(change), event));
    return createElement(tag, { ...props, ...typed, onChange }, ...(inside as unknown[]));
  };

  function read(value: ViewValue): unknown {
    if (!Array.isArray(value)) return value;
    if (value[0] === "f") return session.handler(value[1]);
    if (value[0] === "n") return draw(value[1]);
    if (value[0] === "a") return value[1].map(read);
    return Object.fromEntries(Object.entries(value[1]).map(([name, item]) => [name, read(item)]));
  }

  const shared = ({ className, style }: Record<string, ViewValue>): Props => ({
    ...(typeof className === "string" ? { className: scopeClasses(className) } : {}),
    ...(style ? { style: readStyle(style) } : {}),
  });

  function drawKit(name: keyof typeof VIEW_KIT, { p = {}, k, c }: ViewNode) {
    const known: readonly string[] = VIEW_KIT[name];
    const props = Object.fromEntries(Object.entries(p).flatMap(([prop, value]) => (known.includes(prop) ? [[prop, read(value)]] : [])));
    const all = { ...props, ...shared(p), key: k };
    const change = p.onChange;
    if (name === "Input" && Array.isArray(change) && change[0] === "f") return createElement(KitInput, { ...all, change: change[1] });
    return createElement(kit[name], all, ...c.map(draw));
  }

  function readTagProps(p: Record<string, ViewValue>): Props {
    const props = Object.entries(p).flatMap(([name, value]): [string, unknown][] => {
      if ((VIEW_SHARED_PROPS as readonly string[]).includes(name) || !isTagProp(name)) return [];
      if (isViewEvent(name)) return Array.isArray(value) && value[0] === "f" ? [[name, (event: Shown) => void tell(value[1], event)]] : [];
      return Array.isArray(value) || (PAINT.has(name) && loadsFile(value)) ? [] : [[name, value]];
    });
    return Object.fromEntries(props);
  }

  function drawTag(tag: string, { p = {}, k, c }: ViewNode) {
    const props: Props = { ...readTagProps(p), ...shared(p), key: k };
    if (tag === "button") props.type = "button";
    if (tag === "input" && !PLAIN_INPUTS.has(String(props.type))) props.type = "text";
    if (props.onDrop && !props.onDragOver) props.onDragOver = (event: Shown) => event.preventDefault();
    else if (props.onDrop) {
      const over = props.onDragOver as (event: Shown) => void;
      props.onDragOver = (event: Shown) => {
        event.preventDefault();
        over(event);
      };
    }
    const change = p.onChange ?? p.onInput;
    if (TYPED.has(tag) && ("value" in props || "checked" in props) && Array.isArray(change) && change[0] === "f") {
      const { onInput: _input, ...others } = props;
      return createElement(TagInput, { ...others, tag, change: change[1], inside: c.map(draw) });
    }
    return createElement(tag, props, ...c.map(draw));
  }

  function draw(tree: ViewTree): unknown {
    if (Array.isArray(tree)) return tree.map((item, index) => draw(isNode(item) && item.k === undefined ? { ...item, k: `_${index}` } : item));
    if (!isNode(tree)) return typeof tree === "string" ? tree : null;
    if (tree.kit !== undefined) return Object.hasOwn(VIEW_KIT, tree.kit) ? drawKit(tree.kit as keyof typeof VIEW_KIT, tree) : null;
    if (tree.t !== undefined) return VIEW_TAGS.includes(tree.t) ? drawTag(tree.t, tree) : null;
    return createElement(Fragment, { key: tree.k }, ...tree.c.map(draw));
  }
  return draw;
}
