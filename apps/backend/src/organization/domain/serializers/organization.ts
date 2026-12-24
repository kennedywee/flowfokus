import type { Schemas } from '@flowfokus/api'
import { asc, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { formatActorName } from '../../../directory/staff.ts'
import type { StaffCaller } from '../../caller.ts'
import { Database } from '../../db/client.ts'
import { locations } from '../../db/schema.ts'
import { loadAppNav, loadLayout, loadShapeState } from '../apps/index.ts'
import { loadSaleNumbering } from '../sales/numbering.ts'

export const serializeStaffOrganization = Effect.fn('Serializers.serializeStaffOrganization')(function* ({
  organization,
  user,
  permissions,
  demo,
}: StaffCaller) {
  const database = yield* Database
  const [orgLocations, numbering] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .select()
          .from(locations)
          .where(eq(locations.organizationId, organization.id))
          .orderBy(asc(locations.name)),
      ),
      loadSaleNumbering(organization.id),
    ],
  )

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
    ...(permissions.includes('members:read') ? { apps: yield* loadAppNav(organization.id, permissions) } : {}),
    ...(yield* loadLayout(organization.id)),
    ...(yield* loadShapeState(organization.id, permissions)),
    actor: {
      name: formatActorName(user),
      email: user.email,
      demo,
      permissions,
    },
  }
  return result
})
