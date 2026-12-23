import { afterAll, afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// WHY: Register Happy DOM dynamically here so other server-render tests do not inherit a global DOM.
GlobalRegistrator.register();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HOLD_MS, HoldButton, isAssistiveClick } = await import("./hold-button");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLElement | undefined;

async function render(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  return host;
}

async function renderButton(onConfirm: () => unknown, props: Partial<React.ComponentProps<typeof HoldButton>> = {}) {
  await render(
    <HoldButton onConfirm={onConfirm} holdLabel="Hold to check in" confirmedLabel="Checked in" {...props}>
      {props.children ?? "Check in"}
    </HoldButton>,
  );
  const button = host!.querySelector<HTMLButtonElement>("button.hold-button");
  if (!button) throw new Error("HoldButton did not render a button");
  return button;
}

function pointer(el: EventTarget, type: string, init: PointerEventInit = {}) {
  el.dispatchEvent(
    new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 1, ...init }),
  );
}

function key(el: Element, type: "keydown" | "keyup", init: KeyboardEventInit = {}) {
  el.dispatchEvent(new KeyboardEvent(type, { key: " ", bubbles: true, cancelable: true, ...init }));
}

const hint = () => document.querySelector(".tooltip");

beforeEach(() => void jest.useFakeTimers());

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  jest.useRealTimers();
});

afterAll(() => GlobalRegistrator.unregister());

describe("HoldButton", () => {
  test("confirms once a pointer press lasts 600 ms, and shows success until the request settles", async () => {
    let settle!: () => void;
    const onConfirm = mock(() => new Promise<void>((resolve) => (settle = resolve)));
    const button = await renderButton(onConfirm);

    await act(async () => pointer(button, "pointerdown"));
    expect(button.hasAttribute("data-holding")).toBe(true);
    await wait(HOLD_MS + 50);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(button.hasAttribute("data-confirmed")).toBe(true);
    expect(button.querySelector(".hold-button__label")?.textContent).toBe("Checked in");

    await act(async () => pointer(document, "pointerup", { buttons: 0 }));
    await act(async () => settle());
    expect(button.hasAttribute("data-confirmed")).toBe(false);
    expect(button.textContent).toBe("Check in");
  });

  test("an early release does nothing and shows the hint", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm);

    await act(async () => pointer(button, "pointerdown"));
    await wait(200);
    await act(async () => {
      pointer(document, "pointerup", { buttons: 0 });
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    });
    await wait(HOLD_MS);

    expect(onConfirm).not.toHaveBeenCalled();
    expect(button.hasAttribute("data-holding")).toBe(false);
    expect(hint()?.hasAttribute("data-open")).toBe(true);
    expect(hint()?.textContent).toBe("Hold to check in");
  });

  test("moving the pointer off the button cancels the hold", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm);

    await act(async () => pointer(button, "pointerdown"));
    await wait(200);
    await act(async () => pointer(button, "pointerleave", { bubbles: false }));
    expect(button.hasAttribute("data-holding")).toBe(false);
    await wait(HOLD_MS);

    expect(onConfirm).not.toHaveBeenCalled();
    expect(hint()?.hasAttribute("data-open")).toBe(true);
  });

  test("a finger that slides off the button cancels, even by a few pixels", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm);
    button.getBoundingClientRect = () => new DOMRect(0, 0, 100, 40);

    await act(async () => pointer(button, "pointerdown", { pointerType: "touch", clientX: 98, clientY: 20 }));
    await wait(200);
    await act(async () => pointer(button, "pointermove", { pointerType: "touch", clientX: 102, clientY: 20 }));
    expect(button.hasAttribute("data-holding")).toBe(false);
    await wait(HOLD_MS);

    expect(onConfirm).not.toHaveBeenCalled();
  });

  test("a second finger sliding off does not cancel the first finger's hold", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm);
    button.getBoundingClientRect = () => new DOMRect(0, 0, 100, 40);

    await act(async () => pointer(button, "pointerdown", { pointerType: "touch", clientX: 50, clientY: 20 }));
    await act(async () => pointer(button, "pointermove", { pointerType: "touch", pointerId: 2, isPrimary: false, clientX: 104, clientY: 20 }));
    await wait(HOLD_MS + 50);

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  test("a second finger leaving the button does not cancel the first finger's hold", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm);

    await act(async () => pointer(button, "pointerdown", { pointerType: "touch", clientX: 50, clientY: 20 }));
    await act(async () => pointer(button, "pointerleave", { pointerType: "touch", pointerId: 2, isPrimary: false, bubbles: false }));
    expect(button.hasAttribute("data-holding")).toBe(true);
    await wait(HOLD_MS + 50);

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  test("holding Space confirms after the same time, and a key repeat does not restart it", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm);

    await act(async () => key(button, "keydown"));
    await wait(400);
    await act(async () => key(button, "keydown", { repeat: true }));
    await wait(HOLD_MS - 400 + 50);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    await act(async () => key(button, "keyup"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  test("a short Enter press does nothing and shows the hint", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm);

    await act(async () => key(button, "keydown", { key: "Enter" }));
    await wait(100);
    await act(async () => key(button, "keyup", { key: "Enter" }));
    await wait(HOLD_MS);

    expect(onConfirm).not.toHaveBeenCalled();
    expect(hint()?.hasAttribute("data-open")).toBe(true);
  });

  test("a failed request hands the button back and reports the error", async () => {
    const reported: unknown[] = [];
    const original = globalThis.reportError;
    globalThis.reportError = (error) => reported.push(error);
    try {
      const button = await renderButton(() => Promise.reject(new Error("The API said no")));
      await act(async () => button.click());

      expect(button.hasAttribute("data-confirmed")).toBe(false);
      expect(button.textContent).toBe("Check in");
      expect(reported).toEqual([new Error("The API said no")]);
    } finally {
      globalThis.reportError = original;
    }
  });

  test("a click from assistive tech confirms at once", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm);

    await act(async () => button.click());

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  test("keeps the action as the name and the hint as the description", async () => {
    const button = await renderButton(() => {});
    const describedBy = button.getAttribute("aria-describedby");

    expect(button.getAttribute("aria-label")).toBeNull();
    expect(button.textContent).toBe("Check in");
    expect(describedBy && document.getElementById(describedBy)?.textContent).toBe("Hold to check in");
  });

  test("keeps the action as the name while the request runs", async () => {
    const button = await renderButton(() => new Promise(() => {}));
    await act(async () => button.click());

    expect(button.hasAttribute("data-confirmed")).toBe(true);
    expect(button.querySelector(".visually-hidden")?.textContent).toBe("Check in");
    expect(button.querySelector(".hold-button__label")?.getAttribute("aria-hidden")).toBe("true");
    expect(button.querySelector(".hold-button__label")?.textContent).toBe("Checked in");
  });

  test("reserves confirmed label width via data attribute and locks minWidth while confirming", async () => {
    let finish!: () => void;
    const button = await renderButton(() => new Promise<void>((resolve) => {
      finish = resolve;
    }));
    const stack = button.querySelector(".hold-button__stack");
    expect(stack?.getAttribute("data-confirmed-label")).toBe("Checked in");

    button.getBoundingClientRect = () => ({ width: 132.4 } as DOMRect);
    await act(async () => button.click());
    expect(button.style.minWidth).toBe("133px");

    await act(async () => finish());
    expect(button.style.minWidth).toBe("");
  });
});

describe("HoldButton shortcut", () => {
  test("holding the key anywhere on the page confirms after 600 ms", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm, { shortcut: "c", fill: "line" });
    expect(button.getAttribute("aria-keyshortcuts")).toBe("C");
    expect(button.querySelector(".kbd")?.textContent).toBe("Hold C");

    await act(async () => key(document.body, "keydown", { key: "c" }));
    expect(button.hasAttribute("data-holding")).toBe(true);
    await wait(HOLD_MS + 50);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await act(async () => key(document.body, "keyup", { key: "c" }));
    expect(button.hasAttribute("data-holding")).toBe(false);
  });

  test("a tap of the key does nothing and shows the hint", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm, { shortcut: "c" });

    await act(async () => key(document.body, "keydown", { key: "c" }));
    await wait(150);
    await act(async () => key(document.body, "keyup", { key: "c" }));
    await wait(HOLD_MS);

    expect(onConfirm).not.toHaveBeenCalled();
    expect(button.hasAttribute("data-holding")).toBe(false);
    expect(hint()?.hasAttribute("data-open")).toBe(true);
  });

  test("Escape cancels a shortcut hold", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm, { shortcut: "c" });

    await act(async () => key(document.body, "keydown", { key: "c" }));
    await wait(200);
    await act(async () => key(document.body, "keydown", { key: "Escape" }));
    expect(button.hasAttribute("data-holding")).toBe(false);
    await wait(HOLD_MS);
    await act(async () => key(document.body, "keyup", { key: "c" }));

    expect(onConfirm).not.toHaveBeenCalled();
  });

  test("typing the key in a field does not hold the button", async () => {
    const onConfirm = mock(() => {});
    const button = await renderButton(onConfirm, { shortcut: "c" });
    const field = document.createElement("input");
    document.body.append(field);

    await act(async () => key(field, "keydown", { key: "c" }));
    await wait(HOLD_MS + 50);

    expect(button.hasAttribute("data-holding")).toBe(false);
    expect(onConfirm).not.toHaveBeenCalled();
    field.remove();
  });
});

describe("HoldButton ring", () => {
  test("is an icon button named by aria-label, and shows only a check when confirmed", async () => {
    const button = await renderButton(() => new Promise(() => {}), { fill: "ring", "aria-label": "Check in", children: <svg /> });
    expect(button.getAttribute("aria-label")).toBe("Check in");
    expect(button.querySelector("circle.hold-button__fill")).not.toBeNull();

    await act(async () => button.click());
    expect(button.hasAttribute("data-confirmed")).toBe(true);
    expect(button.querySelector(".hold-button__label")?.textContent).toBe("");
  });
});

describe("isAssistiveClick", () => {
  test("treats a click with no pointer behind it as assistive tech", () => {
    expect(isAssistiveClick({ detail: 0, pointerType: "mouse" })).toBe(true);
    expect(isAssistiveClick({ detail: 1, pointerType: "" })).toBe(true);
    expect(isAssistiveClick({ detail: 1, pointerType: "mouse" })).toBe(false);
    expect(isAssistiveClick({ detail: 1, pointerType: "touch" })).toBe(false);
    expect(isAssistiveClick({ detail: 1, pointerType: "pen" })).toBe(false);
    expect(isAssistiveClick({ detail: 1 })).toBe(false);
  });
});

describe("reduced motion", () => {
  const css = readFileSync(new URL("../../styles/components.css", import.meta.url), "utf8");
  const block = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {\n  /* No scale and no sweep"));
  const reduced = block.slice(0, block.indexOf("\n}\n"));

  test("drops the scale and the sweep, and fades the fill in over the hold time", () => {
    expect(reduced).toContain(".button.hold-button[data-holding] {\n    transform: none;");
    expect(reduced).toMatch(/\.hold-button__fill,\n  \.hold-button\[data-holding\] \.hold-button__fill \{\n    transform: none;/);
    expect(reduced).toContain("transition: opacity var(--duration-hold) var(--ease-in);");
  });

  test("the fill is exempt from base.css cutting every transition to 1ms", () => {
    const base = readFileSync(new URL("../../styles/base.css", import.meta.url), "utf8");
    expect(base).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^}]*\*:not\(\.hold-button__fill\),/);
  });
});
