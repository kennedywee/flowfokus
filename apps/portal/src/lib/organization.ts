import { getRouteApi } from "@tanstack/react-router";
import type { Permission } from "@flowfokus/api";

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

export function gymSiteLive(organization: { published: boolean; features: readonly string[] }): boolean {
  return organization.published && organization.features.includes("gym_site");
}

export function useLocationName() {
  const organization = useOrganization();
  return (id: string | null) =>
    id === null ? "All locations" : (organization.locations.find((location) => location.id === id)?.name ?? "Unknown location");
}

export function useDeskLocation() {
  const organization = useOrganization();
  const { deskLocationId } = orgRoute.useLoaderData();
  return organization.locations.find((location) => location.id === deskLocationId) ?? organization.locations[0] ?? null;
}
