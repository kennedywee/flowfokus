import { getRouteApi } from "@tanstack/react-router";
import type { Permission } from "@flowfokus/api";
import type { PagePath } from "./pages";
import { namedPages } from "./sidebar";
import { ALL_LOCATIONS } from "./validate";

export { ALL_LOCATIONS };

const orgRoute = getRouteApi("/$org");

export function useOrganization() {
  const { organization } = orgRoute.useLoaderData();
  if (!organization?.ok) throw new Error("Organization is not loaded");
  return organization.data;
}

export function useCan() {
  const organization = useOrganization();
  return (permission: Permission) => organization.actor.permissions.includes(permission);
}

export function usePageLabel(to: PagePath): string {
  return namedPages(useOrganization()).find((page) => page.to === to)?.label ?? "";
}

export function siteUrl(slug: string, path: string, portalHostname: string): string {
  const local = portalHostname === "localhost" || portalHostname === "127.0.0.1" || portalHostname.endsWith(".localhost");
  if (local) return `http://${slug}.localhost:4002${path}`;
  const domain = portalHostname === "staging-portal.sewabro.com" ? "staging-gym.sewabro.com" : "flowfokus.com";
  return `https://${slug}.${domain}${path}`;
}

export function useLocationName() {
  const organization = useOrganization();
  return (id: string | null) =>
    id === null ? "All locations" : (organization.locations.find((location) => location.id === id)?.name ?? "Unknown location");
}

export function resolveLocationScope<T extends { id: string }>(locations: readonly T[], deskLocationId: string | null): T | null {
  if (locations.length <= 1) return locations[0] ?? null;
  if (deskLocationId === null || deskLocationId === ALL_LOCATIONS) return null;
  return locations.find((location) => location.id === deskLocationId) ?? null;
}

export function useLocationScope() {
  const organization = useOrganization();
  const { deskLocationId } = orgRoute.useLoaderData();
  return resolveLocationScope(organization.locations, deskLocationId);
}

export function useDeskLocation() {
  const organization = useOrganization();
  return useLocationScope() ?? organization.locations[0] ?? null;
}
