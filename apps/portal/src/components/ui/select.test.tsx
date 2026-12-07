import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

// WHY: Register Happy DOM dynamically here so other server-render tests do not inherit a global DOM.
GlobalRegistrator.register();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Select } = await import("./select");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLElement | undefined;

async function render(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  return host;
}

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = "";
});

afterAll(() => GlobalRegistrator.unregister());

const themes = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

describe("Select", () => {
  test("is a combobox named by its label that shows the chosen label", async () => {
    const page = await render(
      <>
        <label htmlFor="theme">Theme</label>
        <Select id="theme" value="light" options={themes} aria-invalid />
      </>,
    );
    const trigger = page.querySelector("#theme")!;
    expect(trigger.getAttribute("role")).toBe("combobox");
    expect(trigger.classList.contains("select")).toBe(true);
    expect(trigger.getAttribute("aria-invalid")).toBe("true");
    expect(trigger.textContent).toContain("Light");
    expect(page.querySelector<HTMLLabelElement>("label")!.control).toBe(trigger as HTMLElement);
  });

  test("reports the picked value", async () => {
    const picked: string[] = [];
    const page = await render(<Select id="theme" aria-label="Theme" value="system" options={themes} onValueChange={(value) => picked.push(value)} />);
    const trigger = page.querySelector<HTMLElement>("#theme")!;
    await act(async () => trigger.click());
    const dark = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.includes("Dark"))!;
    await act(async () => dark.click());
    expect(picked).toEqual(["dark"]);
  });

  test("adds a search field only to long lists", async () => {
    const zones = Array.from({ length: 5 }, (_, index) => ({ value: `zone-${index}`, label: `Zone ${index}` }));
    const page = await render(<Select id="zone" aria-label="Time zone" value="zone-0" options={zones} searchLabel="Search time zones" />);
    await act(async () => page.querySelector<HTMLElement>("#zone")!.click());
    const search = document.querySelector<HTMLInputElement>('[aria-label="Search time zones"]')!;
    expect(search).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "zone 4");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const shown = [...document.querySelectorAll<HTMLElement>('[role="option"]')].filter((option) => !option.hidden).map((option) => option.textContent);
    expect(shown).toEqual(["Zone 4"]);
  });

  test("picks the only match from the keyboard after a search", async () => {
    const picked: string[] = [];
    const zones = Array.from({ length: 5 }, (_, index) => ({ value: `zone-${index}`, label: `Zone ${index}` }));
    const page = await render(
      <Select id="zone" aria-label="Time zone" value="zone-0" options={zones} searchLabel="Search time zones" onValueChange={(value) => picked.push(value)} />,
    );
    await act(async () => page.querySelector<HTMLElement>("#zone")!.click());
    const search = document.querySelector<HTMLInputElement>('[aria-label="Search time zones"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "zone 4");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    await act(async () => search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(picked).toEqual(["zone-4"]);
  });

  test("says when nothing matches the search", async () => {
    const zones = Array.from({ length: 5 }, (_, index) => ({ value: `zone-${index}`, label: `Zone ${index}` }));
    const page = await render(<Select id="zone" aria-label="Time zone" value="zone-0" options={zones} searchLabel="Search time zones" />);
    await act(async () => page.querySelector<HTMLElement>("#zone")!.click());
    const search = document.querySelector<HTMLInputElement>('[aria-label="Search time zones"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "zzz");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.querySelector('[data-slot="select-empty"]')?.textContent).toBe("Nothing matches.");
  });

  test("keeps short fixed lists plain and searches lists from data", async () => {
    const page = await render(
      <>
        <Select id="theme" aria-label="Theme" value="light" options={themes} />
        <Select id="where" aria-label="Location" value="light" options={themes} searchable searchLabel="Search locations" />
      </>,
    );
    await act(async () => page.querySelector<HTMLElement>("#theme")!.click());
    expect(document.querySelector('[data-slot="select-input"]')).toBeNull();
    await act(async () => page.querySelector<HTMLElement>("#where")!.click());
    expect(document.querySelector('[aria-label="Search locations"]')?.getAttribute("data-slot")).toBe("select-input");
  });

  test("shows groups", async () => {
    const page = await render(
      <Select id="jump" aria-label="Jump" value="" placeholder="All" options={[{ group: "Core", options: themes }]} />,
    );
    expect(page.querySelector("#jump")!.textContent).toContain("All");
    await act(async () => page.querySelector<HTMLElement>("#jump")!.click());
    expect(document.body.textContent).toContain("Core");
  });
});
