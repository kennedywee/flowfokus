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
export const SITE_VIEW_PAGES = ["offers", "schedule", "account", "sign_in"] as const;
export type SiteViewPage = (typeof SITE_VIEW_PAGES)[number];

export const VIEW_ICONS = [
  "activity", "add", "calendar", "check", "close", "edit", "item", "left", "location", "money", "people", "products", "right", "search", "time", "warning",
] as const;
export type ViewIcon = (typeof VIEW_ICONS)[number];

export const VIEW_APP = ["run", "add", "change", "together", "open", "checkIn", "request", "goTo"] as const;
export type ViewAppCall = (typeof VIEW_APP)[number];

// WHY: The portal draws what a view sends, in the page of the person. A list of what may pass is a wall, and a list of what may not is a guess.
export const VIEW_TAGS: readonly string[] = [
  "a", "abbr", "article", "aside", "b", "blockquote", "br", "button", "caption", "code", "col", "colgroup", "dd", "details", "div", "dl", "dt", "em",
  "fieldset", "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "i", "input", "kbd", "label", "legend", "li",
  "main", "mark", "meter", "nav", "ol", "optgroup", "option", "output", "p", "pre", "progress", "q", "s", "section", "select", "small", "span",
  "strong", "sub", "summary", "sup", "table", "tbody", "td", "textarea", "tfoot", "th", "thead", "time", "tr", "u", "ul", "wbr",
  "svg", "g", "path", "circle", "ellipse", "line", "polyline", "polygon", "rect", "text", "tspan", "defs", "linearGradient", "radialGradient", "stop",
];

const TAG_PROPS: ReadonlySet<string> = new Set([
  "autoComplete", "checked", "colSpan", "cols", "dateTime", "defaultChecked", "defaultValue", "dir", "disabled", "draggable", "hidden", "high",
  "inputMode", "label", "lang", "low", "max", "maxLength", "min", "minLength", "multiple", "open", "optimum", "placeholder", "readOnly", "reversed",
  "role", "rowSpan", "rows", "scope", "selected", "size", "span", "start", "step", "tabIndex", "title", "type", "value",
  "clipRule", "cx", "cy", "d", "dominantBaseline", "dx", "dy", "fill", "fillOpacity", "fillRule", "fontSize", "fontWeight", "gradientTransform",
  "gradientUnits", "height", "offset", "opacity", "pathLength", "points", "preserveAspectRatio", "r", "rx", "ry", "stopColor", "stopOpacity", "stroke",
  "strokeDasharray", "strokeDashoffset", "strokeLinecap", "strokeLinejoin", "strokeOpacity", "strokeWidth", "textAnchor", "transform", "vectorEffect",
  "viewBox", "width", "x", "x1", "x2", "y", "y1", "y2",
]);
const VIEW_TAG_PROP = /^(?:aria|data)-[a-z0-9-]+$/;
const VIEW_EVENT = /^on[A-Z][A-Za-z]+$/;

export const isViewEvent = (name: string) => VIEW_EVENT.test(name);
export const isTagProp = (name: string) => TAG_PROPS.has(name) || VIEW_TAG_PROP.test(name) || isViewEvent(name);

const LOADS = /url\s*\(|image-set|src\s*\(|\\/i;
export const loadsFile = (value: unknown) => typeof value === "string" && LOADS.test(value);

const CLASS_START = /\.(?=-?[A-Za-z_])/g;
const CLASS_PREFIX = "v-";

// WHY: A view picks its own class names, so a prefix keeps them apart from the classes of the portal.
export const scopeClasses = (names: string) =>
  names
    .split(/\s+/)
    .filter(Boolean)
    .map((name) => `${CLASS_PREFIX}${name}`)
    .join(" ");

const AT_RULES = /@(?!media\b|container\b|supports\b|keyframes\b)[\w-]*/i;

export function readViewCss(raw: string): { ok: true; css: string } | { ok: false; problem: string } {
  const css = raw.replaceAll(/\/\*[\s\S]*?\*\//g, " ");
  if (loadsFile(css) || /@import|expression\s*\(|<\//i.test(css)) return { ok: false, problem: "The css of a view cannot load a file." };
  const rule = AT_RULES.exec(css);
  if (rule) return { ok: false, problem: `The css of a view cannot use ${rule[0]}.` };
  if (css.includes("/*")) return { ok: false, problem: "The css of a view has a comment without its end." };
  let depth = 0;
  let quote = "";
  for (const letter of css) {
    if (quote) {
      if (letter === quote) quote = "";
      else if ("{}\n".includes(letter)) return { ok: false, problem: "The css of a view has a text with a bracket or a new line." };
      continue;
    }
    if (letter === '"' || letter === "'") quote = letter;
    if (letter === "{") depth += 1;
    if (letter === "}") depth -= 1;
    if (depth < 0) break;
  }
  if (quote) return { ok: false, problem: "The css of a view has a text without its end." };
  if (depth !== 0) return { ok: false, problem: "The css of a view has a bracket without its pair." };
  return { ok: true, css: `@scope (.app-view) { ${css.replaceAll(CLASS_START, `.${CLASS_PREFIX}`)} }` };
}
