import type { Schemas } from "@flowfokus/api";
import type { IconName } from "@/components/ui/icon";
import type { PagePath } from "../../lib/pages";
import { sidebarGroups } from "../../lib/sidebar";

type Blueprint = Schemas["AppBlueprint"];
type Organization = Schemas["StaffOrganization"];

const SHOWN_PAGES = 5;

export const businesses = (blueprints: readonly Blueprint[]) => blueprints.filter(({ manifest }) => manifest.sidebar);

export function pagesOf({ manifest }: Pick<Blueprint, "manifest">): string {
  const { pages, sidebar } = manifest;
  const permissions = ["programs:read", "members:read", "purchases:read", "products:read"] as const;
  const app = { slug: "new", name: manifest.name, icon: manifest.icon, pages: pages.map(({ slug, title }) => ({ slug, title })) };
  const groups = sidebarGroups({ actor: { permissions }, apps: [app], sidebar: { app: "new", groups: sidebar?.groups ?? [] } });
  return groups.flatMap(({ items }) => items.map(({ label }) => label)).slice(0, SHOWN_PAGES).join(", ");
}

const SUGGESTIONS: Record<string, readonly string[]> = {
  "golf-club": ["Track lockers and who has each one", "Only members with a weekend membership can book on a weekend", "Move the navigation to tabs on top"],
  gym: ["Track lockers and who has each one", "Add an emergency contact to members", "Make a waiver"],
  "fighting-gym": ["Track gloves on loan", "Add a weight class to members", "Make a waiver"],
  "pilates-studio": ["Track reformers and their last service", "Add an injury note to members", "Make a health form"],
  spa: ["Track gift cards", "Add a favorite therapist to members", "Make a health form"],
};
const USUAL = ["Track lockers and who has each one", "Add an emergency contact to members", "Move the navigation to tabs on top"];

export const suggestionsFor = (kind: string | undefined): readonly string[] => (kind && SUGGESTIONS[kind]) || USUAL;

type Need = Exclude<NonNullable<Organization["shape"]>["missing"][number], "locations">;

export const NEEDS: readonly { need: Need; icon: IconName; list: PagePath; add: "/$org/programs/new" | "/$org/products/new" | "/$org/members/new" }[] = [
  { need: "programs", icon: "programs", list: "/$org/programs", add: "/$org/programs/new" },
  { need: "products", icon: "products", list: "/$org/products", add: "/$org/products/new" },
  { need: "members", icon: "members", list: "/$org/members", add: "/$org/members/new" },
];
