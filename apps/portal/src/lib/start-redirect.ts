import { redirect } from "@tanstack/react-router";
import type { Permission } from "@flowfokus/api";
import type { SettingsSlug } from "../features/settings/sections";
import { startPage } from "./pages";

type OrganizationMatch = {
  loaderData?: {
    organization: { ok: true; data: { actor: { permissions: Permission[] } } } | { ok: false } | null;
  };
};

export async function redirectToStart(
  slug: string,
  parentMatch: Promise<OrganizationMatch>,
  settings?: SettingsSlug,
): Promise<null> {
  const organization = (await parentMatch).loaderData?.organization;
  if (!organization?.ok) return null;
  const page = startPage(organization.data.actor.permissions);
  if (!page) throw redirect({ to: "/$org/settings", params: { org: slug }, search: { settings: settings ?? "general" }, replace: true });
  throw redirect({ to: page.to, params: { org: slug }, search: settings ? { settings } : {}, replace: true });
}

export async function redirectToSettings(
  slug: string,
  settings: SettingsSlug,
  parentMatch: Promise<OrganizationMatch>,
  stay = false,
): Promise<null> {
  const organization = (await parentMatch).loaderData?.organization;
  if (!organization?.ok) return null;
  const page = startPage(organization.data.actor.permissions);
  if (page) throw redirect({ to: page.to, params: { org: slug }, search: { settings }, replace: true });
  if (stay) return null;
  throw redirect({ to: "/$org/settings", params: { org: slug }, search: { settings }, replace: true });
}
