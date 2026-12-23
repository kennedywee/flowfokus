import type { IconName } from "@/components/ui/icon";

const SETTINGS_SLUGS = ["appearance", "general", "sales", "site", "locations", "labs", "staff", "roles", "features"] as const;
export type SettingsSlug = (typeof SETTINGS_SLUGS)[number];

export type SettingsGroup = "You" | "Business" | "Team" | "Developer";

export interface SettingsPageInfo {
  slug: SettingsSlug;
  label: string;
  icon: IconName;
  group: SettingsGroup;
  keywords: readonly string[];
}

export const SETTINGS_PAGES: readonly SettingsPageInfo[] = [
  { slug: "appearance", label: "Appearance", icon: "appearance", group: "You", keywords: ["theme", "dark", "light", "system"] },
  { slug: "general", label: "General", icon: "general", group: "Business", keywords: ["name", "time zone", "timezone", "currency"] },
  { slug: "sales", label: "Sales", icon: "sales", group: "Business", keywords: ["sale number", "invoice", "receipt", "prefix", "suffix"] },
  { slug: "site", label: "Public site", icon: "site", group: "Business", keywords: ["website", "public", "publish", "address"] },
  { slug: "locations", label: "Locations", icon: "location", group: "Business", keywords: ["address", "branch"] },
  { slug: "labs", label: "Labs", icon: "labs", group: "Business", keywords: ["beta", "try", "early", "preview"] },
  { slug: "staff", label: "Staff", icon: "staff", group: "Team", keywords: ["invite", "team", "people", "access"] },
  { slug: "roles", label: "Roles", icon: "roles", group: "Team", keywords: ["permissions", "access"] },
  { slug: "features", label: "Features", icon: "developer", group: "Developer", keywords: ["flags", "developer", "labs", "workos"] },
];

export const SETTINGS_GROUPS: readonly SettingsGroup[] = ["You", "Business", "Team", "Developer"];

export interface SettingsReach {
  features: readonly string[];
  labs: readonly unknown[];
  permissions: readonly string[];
}

export function settingsPagesFor(reach: SettingsReach): SettingsPageInfo[] {
  return SETTINGS_PAGES.filter((page) => {
    switch (page.slug) {
      case "site":
        return reach.features.includes("site");
      case "labs":
        return reach.labs.length > 0;
      case "features":
        return reach.permissions.includes("features:manage");
      case "appearance":
      case "general":
      case "sales":
      case "locations":
      case "staff":
      case "roles":
        return true;
    }
  });
}

function isSettingsSlug(value: unknown): value is SettingsSlug {
  return typeof value === "string" && (SETTINGS_SLUGS as readonly string[]).includes(value);
}

export function readSettingsSearch(search: Record<string, unknown>): { settings?: SettingsSlug } {
  const settings = search.settings === "gym-site" ? "site" : search.settings;
  return isSettingsSlug(settings) ? { settings } : {};
}

export function matchSettingsPages(query: string, pages: readonly SettingsPageInfo[] = SETTINGS_PAGES): SettingsPageInfo[] {
  const words = query.trim().toLowerCase();
  if (!words) return [...pages];
  return pages.filter(
    (page) => page.label.toLowerCase().includes(words) || page.keywords.some((keyword) => keyword.includes(words)),
  );
}

const OLD_NAMES: Record<string, SettingsSlug> = {
  organization: "general",
  general: "general",
  notifications: "general",
  locations: "locations",
  team: "staff",
  staff: "staff",
  roles: "roles",
  appearance: "appearance",
  "gym-site": "site",
  site: "site",
};

export function settingsFromOldLink(value: unknown): SettingsSlug | undefined {
  if (typeof value !== "string") return undefined;
  const key = value.trim().toLowerCase();
  return Object.hasOwn(OLD_NAMES, key) ? OLD_NAMES[key] : undefined;
}

type PageLocation = { pathname: string; search: object };

export function onlySettingsChanged(current: PageLocation, next: PageLocation): boolean {
  if (current.pathname !== next.pathname) return false;
  const { settings: _a, ...before } = current.search as Record<string, unknown>;
  const { settings: _b, ...after } = next.search as Record<string, unknown>;
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].every((key) => JSON.stringify(before[key]) === JSON.stringify(after[key]));
}
