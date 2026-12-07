import type { Schemas } from "@flowfokus/api";

export interface StaffOrganizationChoice {
  slug: string;
  name: string;
  role: string;
  active: boolean;
}

export function toOrganizationChoices(
  memberships: Schemas["StaffMembership"][],
  sessionOrganizationId: string | null,
): StaffOrganizationChoice[] {
  return memberships.map(({ slug, name, role, workos_organization_id }) => ({
    slug,
    name,
    role,
    active: sessionOrganizationId !== null && workos_organization_id === sessionOrganizationId,
  }));
}

export function startOrganization(organizations: StaffOrganizationChoice[]): string | null {
  const active = organizations.find((organization) => organization.active);
  if (active) return active.slug;
  return organizations.length === 1 ? organizations[0]!.slug : null;
}
