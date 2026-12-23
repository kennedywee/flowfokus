import type { Schemas } from '@flowfokus/api'
import { asc, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { loadFeatureList } from '../../../directory/features.ts'
import { formatActorName } from '../../../directory/staff.ts'
import type { StaffCaller } from '../../caller.ts'
import { Database } from '../../db/client.ts'
import { locations } from '../../db/schema.ts'
import { loadAppNav } from '../apps/index.ts'
import { loadSaleNumbering } from '../sales/numbering.ts'

export const serializeStaffOrganization = Effect.fn('Serializers.serializeStaffOrganization')(function* ({
  organization,
  user,
  permissions,
  demo,
}: StaffCaller) {
  const database = yield* Database
  const [orgLocations, numbering, featureList] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .select()
          .from(locations)
          .where(eq(locations.organizationId, organization.id))
          .orderBy(asc(locations.name)),
      ),
      loadSaleNumbering(organization.id),
      loadFeatureList(organization.id),
    ],
  )

  const inEffect = featureList.filter((f) => f.in_effect).map((f) => f.key)

  const result: Schemas['StaffOrganization'] = {
    id: organization.id,
    slug: organization.slug,
    name: organization.name,
    timezone: organization.timezone,
    currency: organization.currency,
    published: organization.published,
    sale_number_prefix: numbering.prefix,
    sale_number_suffix: numbering.suffix,
    next_sale_number: numbering.nextNumber,
    locations: orgLocations.map((loc) => ({ id: loc.id, name: loc.name, address: loc.address })),
    features: inEffect,
    ...(inEffect.includes('apps') && permissions.includes('members:read') ? { apps: yield* loadAppNav(organization.id) } : {}),
    labs: featureList
      .filter((f) => f.state === 'labs')
      .map((f) => ({ key: f.key, name: f.name, description: f.description, enabled: f.enabled })),
    actor: {
      name: formatActorName(user),
      email: user.email,
      demo,
      permissions,
    },
  }
  return result
})
