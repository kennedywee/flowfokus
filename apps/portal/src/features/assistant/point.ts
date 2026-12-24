const MAX_PART = 500;
const MAX_TEXT = 120;
const LATE_CLICK_MS = 400;
const POINTING = "pointing";

const textOf = (element: Element) => {
  const named = element.getAttribute("aria-label") ?? (element instanceof HTMLElement ? element.innerText : element.textContent);
  const text = (named ?? "").replace(/\s+/g, " ").trim();
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
};

const KIND: Record<string, string> = { a: "link", button: "button", input: "field", select: "field", textarea: "field", h1: "heading", h2: "heading", h3: "heading", li: "row", tr: "row", td: "cell", svg: "drawing" };

const kindOf = (element: Element) => element.getAttribute("role") ?? KIND[element.localName] ?? "part";

const isOwnText = (element: Element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());

// WHY: The assistant has the source, not the page. The words on a part and around it are what it can find again there.
function describePart(element: Element, root: Element): string {
  const control = element.closest("button, a, input, select, textarea, [role=button]");
  const target = control && root.contains(control) ? control : element;
  const own = textOf(target);
  const around: string[] = [];
  for (let parent = target.parentElement; parent && root.contains(parent) && around.length < 2; parent = parent.parentElement) {
    const text = textOf(parent);
    if (text && text !== own && !around.includes(text) && (isOwnText(parent) || parent.children.length > 1)) around.push(text);
  }
  return [`${kindOf(target)}${own ? ` "${own}"` : ""}`, ...around.map((text) => `inside "${text}"`)].join(", ").slice(0, MAX_PART);
}

let cancel: (() => void) | null = null;

const HELD = ["pointerdown", "mousedown", "mouseup", "touchstart", "dragstart"] as const;

export function pickPart(): Promise<string | null> {
  cancel?.();
  const root = document.querySelector("main");
  if (!root) return Promise.resolve(null);
  return new Promise((resolve) => {
    const outline = document.createElement("div");
    outline.className = "point-outline";
    outline.hidden = true;
    document.body.append(outline);
    document.documentElement.dataset[POINTING] = "true";

    const partAt = ({ target }: Event) => (target instanceof Element && target !== root && root.contains(target) ? target : null);
    const finish = (part: string | null) => {
      stop.abort();
      outline.remove();
      delete document.documentElement.dataset[POINTING];
      cancel = null;
      resolve(part);
    };
    const stop = new AbortController();
    const listen = { capture: true, signal: stop.signal };
    cancel = () => finish(null);

    document.addEventListener(
      "pointermove",
      (event) => {
        const part = partAt(event);
        outline.hidden = !part;
        if (!part) return;
        const { left, top, width, height } = part.getBoundingClientRect();
        Object.assign(outline.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
      },
      listen,
    );
    for (const name of HELD) {
      document.addEventListener(name, (event) => partAt(event) && (event.preventDefault(), event.stopPropagation()), { ...listen, passive: false });
    }
    // WHY: A phone sends no click after a held touch, so the end of the touch picks the part. Some send it anyway, and it must not press the part.
    document.addEventListener(
      "pointerup",
      (event) => {
        const part = partAt(event);
        if (!part) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.pointerType !== "touch") return;
        document.addEventListener("click", (late) => partAt(late) && (late.preventDefault(), late.stopPropagation()), { capture: true, once: true, signal: AbortSignal.timeout(LATE_CLICK_MS) });
        finish(describePart(part, root));
      },
      listen,
    );
    document.addEventListener(
      "click",
      (event) => {
        const part = partAt(event);
        event.preventDefault();
        event.stopPropagation();
        finish(part && describePart(part, root));
      },
      listen,
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        finish(null);
      },
      listen,
    );
  });
}
