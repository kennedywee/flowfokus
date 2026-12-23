import type { Schemas } from '@flowfokus/api'
import { and, eq, or } from 'drizzle-orm'
import { Effect } from 'effect'
import { Directory } from './client.ts'
import { features, organizations } from './schema.ts'

export const FEATURE_LIST: Record<Schemas['FeatureKey'], { name: string; description: string }> = {
  site: {
    name: 'Public site',
    description: "Public pages, the shop, and the member area at the business's own address.",
  },
  forms: {
    name: 'Forms',
    description: 'Waivers and questions that members answer when they book online.',
  },
  apps: {
    name: 'Apps',
    description: 'Pages and records that the business puts together for its own work, such as locker rentals.',
  },
  app_code: {
    name: 'Code in apps',
    description: 'Lets an action of an app decide with code, for example which price to use.',
  },
  assistant: {
    name: 'Assistant',
    description: 'A chat that drafts apps. A person applies each draft. Needs Apps.',
  },
  objects: {
    name: 'Metaobjects',
    description: 'Records with fields the business chooses, such as supplier contacts or equipment.',
  },
}

export function isKnownFeatureKey(key: string): key is Schemas['FeatureKey'] {
  return Object.hasOwn(FEATURE_LIST, key)
}

export function siteFeatureEnabledJoin() {
  return and(
    eq(features.organizationId, organizations.id),
    eq(features.key, 'site'),
    or(eq(features.state, 'on'), and(eq(features.state, 'labs'), eq(features.enabled, true))),
  )
}

export const loadFeatureList = Effect.fn('Directory.loadFeatureList')(function* (organizationId: string) {
  const directory = yield* Directory
  const rows = yield* directory.query((db) =>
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

export const isFeatureInEffect = Effect.fn('Directory.isFeatureInEffect')(function* (
  organizationId: string,
  key: Schemas['FeatureKey'],
) {
  const list = yield* loadFeatureList(organizationId)
  return list.some((feature) => feature.key === key && feature.in_effect)
})
