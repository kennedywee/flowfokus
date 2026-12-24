export const VIEW_MODULE = "flowfokus";

export const VIEW_SHARED_PROPS = ["key", "children", "className", "style"] as const;

// WHY: The backend checks the code of a view against these props, and the portal draws them, so both read the same list.
export const VIEW_KIT = {
  Stack: ["gap"],
  Row: ["gap", "align", "justify", "wrap"],
  Grid: ["gap", "columns", "min"],
  Card: ["title", "action", "tone", "onClick", "label"],
  Title: ["size"],
  Text: ["size", "muted", "strong", "tone"],
  Badge: ["tone"],
  Avatar: ["name", "size"],
  Icon: ["name", "size"],
  Stat: ["label", "value", "hint", "tone"],
  Progress: ["label", "value", "max", "tone"],
  Ring: ["label", "value", "max", "tone", "size"],
  Bars: ["label", "items"],
  Empty: ["title", "action"],
  Button: ["variant", "icon", "disabled", "label", "onClick"],
  Tabs: ["label", "items", "value", "onChange"],
  Select: ["label", "options", "value", "placeholder", "onChange"],
  Input: ["label", "value", "type", "placeholder", "hideLabel", "onChange"],
  Checkbox: ["label", "checked", "onChange"],
  Stepper: ["label", "value", "min", "max", "onChange"],
  DayPicker: ["label", "value", "today", "days", "marks", "onChange"],
  Dialog: ["open", "title", "footer", "onClose"],
  Menu: ["label", "items"],
  Board: ["label", "columns", "cards", "onMove", "onOpen"],
  Schedule: ["label", "from", "to", "columns", "items", "now", "onOpen", "onSlot", "onMove"],
  Style: ["css"],
} as const satisfies Record<string, readonly string[]>;

export type ViewComponent = keyof typeof VIEW_KIT;

export const VIEW_HOOKS = ["useState", "useReducer", "useMemo", "useCallback"] as const;
export type ViewHook = (typeof VIEW_HOOKS)[number];

export const VIEW_PAGES = ["calendar", "members", "new_member", "sales", "new_sale", "programs", "products"] as const;
export type ViewPage = (typeof VIEW_PAGES)[number];

export const VIEW_ICONS = [
  "activity", "add", "calendar", "check", "close", "edit", "item", "left", "location", "money", "people", "products", "right", "search", "time", "warning",
] as const;
export type ViewIcon = (typeof VIEW_ICONS)[number];

export const VIEW_REFUSED: { tags: readonly string[]; props: readonly string[] } = {
  tags: ["script", "iframe", "object", "embed", "link", "meta", "base", "style", "form", "html", "head", "body", "frame", "template"],
  props: ["dangerouslySetInnerHTML", "srcDoc", "ref", "href", "xlinkHref", "action", "formAction", "id"],
};

const CLASS_START = /\.(?=-?[A-Za-z_])/g;
const CLASS_PREFIX = "v-";

// WHY: A view picks its own class names, so a prefix keeps them apart from the classes of the portal.
export const scopeClasses = (names: string) =>
  names
    .split(/\s+/)
    .filter(Boolean)
    .map((name) => `${CLASS_PREFIX}${name}`)
    .join(" ");

export function readViewCss(css: string): { ok: true; css: string } | { ok: false; problem: string } {
  if (/@import|url\s*\(|expression\s*\(|<\//i.test(css)) return { ok: false, problem: "The css of a view cannot load a file." };
  let depth = 0;
  for (const letter of css) {
    if (letter === "{") depth += 1;
    if (letter === "}") depth -= 1;
    if (depth < 0) break;
  }
  if (depth !== 0) return { ok: false, problem: "The css of a view has a bracket without its pair." };
  return { ok: true, css: `@scope (.app-view) { ${css.replaceAll(CLASS_START, `.${CLASS_PREFIX}`)} }` };
}
