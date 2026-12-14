import type { Permission, Schemas } from '@flowfokus/api'
import { asc, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { features, locations } from '../../db/schema.ts'
import type { OrganizationRow, UserRow } from '../../env.ts'
import { formatActorName } from '../../http/auth.ts'

export const FEATURE_LIST: Record<Schemas['FeatureKey'], { name: string; description: string }> = {
  gym_site: {
    name: 'Gym site',
    description: "Public pages, the shop, and the member area at the gym's own address.",
  },
}

export function isKnownFeatureKey(key: string): key is Schemas['FeatureKey'] {
  return key === 'gym_site'
}

export const loadFeatureList = Effect.fn('Serializers.loadFeatureList')(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db.select().from(features).where(eq(features.organizationId, organizationId)),
  )
  const byKey = new Map(rows.map((row) => [row.key, row]))
  const keys = Object.keys(FEATURE_LIST) as Schemas['FeatureKey'][]
  return keys.map((key): Schemas['DeveloperFeature'] => {
    const row = byKey.get(key)
    const state = row?.state ?? 'off'
    const enabled = state === 'labs' && Boolean(row?.enabled)
    return {
      key,
      name: FEATURE_LIST[key].name,
      description: FEATURE_LIST[key].description,
      state,
      enabled,
      in_effect: state === 'on' || (state === 'labs' && enabled),
    }
  })
})

export const serializeStaffOrganization = Effect.fn('Serializers.serializeStaffOrganization')(function* (
  organization: OrganizationRow,
  user: UserRow,
  permissions: Permission[],
  demo: boolean,
) {
  const database = yield* Database
  const [orgLocations, featureList] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .select()
          .from(locations)
          .where(eq(locations.organizationId, organization.id))
          .orderBy(asc(locations.name)),
      ),
      loadFeatureList(organization.id),
    ],
    { concurrency: 'unbounded' },
  )

  const result: Schemas['StaffOrganization'] = {
    id: organization.id,
    slug: organization.slug,
    name: organization.name,
    timezone: organization.timezone,
    currency: organization.currency,
    published: organization.published,
    sale_number_prefix: organization.saleNumberPrefix,
    sale_number_suffix: organization.saleNumberSuffix,
    next_sale_number: organization.nextSaleNumber,
    locations: orgLocations.map((loc) => ({ id: loc.id, name: loc.name, address: loc.address })),
    features: featureList.filter((f) => f.in_effect).map((f) => f.key),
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
