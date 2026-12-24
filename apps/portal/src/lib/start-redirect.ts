import { redirect } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import type { SettingsSlug } from "../features/settings/sections";
import { type NavItem, startItem } from "./sidebar";

type OrganizationMatch = {
  loaderData?: {
    organization: { ok: true; data: Schemas["StaffOrganization"] } | { ok: false } | null;
  };
};

const toItem = (slug: string, item: NavItem, settings?: SettingsSlug) => {
  const search = settings ? { settings } : {};
  return "page" in item
    ? redirect({ to: item.page.to, params: { org: slug }, search, replace: true })
    : redirect({
        to: "/$org/apps/$appSlug/$pageSlug",
        params: { org: slug, appSlug: item.app.slug, pageSlug: item.pageSlug },
        search,
        replace: true,
      });
};

export async function redirectToStart(
  slug: string,
  parentMatch: Promise<OrganizationMatch>,
  settings?: SettingsSlug,
): Promise<null> {
  const organization = (await parentMatch).loaderData?.organization;
  if (!organization?.ok) return null;
  if (organization.data.shape?.empty) throw redirect({ to: "/$org/start", params: { org: slug }, search: settings ? { settings } : {}, replace: true });
  const item = startItem(organization.data);
  if (!item) throw redirect({ to: "/$org/settings", params: { org: slug }, search: { settings: settings ?? "general" }, replace: true });
  throw toItem(slug, item, settings);
}

export async function redirectToSettings(
  slug: string,
  settings: SettingsSlug,
  parentMatch: Promise<OrganizationMatch>,
  stay = false,
): Promise<null> {
  const organization = (await parentMatch).loaderData?.organization;
  if (!organization?.ok) return null;
  const item = startItem(organization.data);
  if (item) throw toItem(slug, item, settings);
  if (stay) return null;
  throw redirect({ to: "/$org/settings", params: { org: slug }, search: { settings }, replace: true });
}
