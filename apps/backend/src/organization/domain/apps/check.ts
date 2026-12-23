import { and, count, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database } from '../../db/client.ts'
import { gymApps, type GymAppVersionRow, objectDefinitions, type StoredManifest } from '../../db/schema.ts'
import { MAX_OBJECTS } from '../objects/index.ts'
import { readManifest } from './manifest.ts'
import type { Problems } from './parts.ts'
import { isApplied } from './store.ts'

const MAX_APPS = 10

const invalid = (problems: Problems) =>
  apiError(422, 'validation_failed', 'The app would not work like this.', problems)

const describeField = ({ kind, reference_target }: StoredManifest['objects'][number]['fields'][number]) =>
  reference_target ? `${kind} to a ${reference_target}` : kind

function historyProblems(manifest: StoredManifest, versions: readonly GymAppVersionRow[]): Problems {
  const known = new Map(
    versions
      .filter(isApplied)
      .flatMap((version) => version.manifest.objects)
      .flatMap(({ type, fields }) => fields.map((field) => [`${type}/${field.id}`, describeField(field)] as const)),
  )
  const problems: Problems = {}
  for (const [o, { type, fields }] of manifest.objects.entries()) {
    for (const [f, field] of fields.entries()) {
      const before = known.get(`${type}/${field.id}`)
      if (before && before !== describeField(field)) {
        problems[`objects.${o}.fields.${f}.kind`] = [`was ${before} before. Add a new field instead`]
      }
    }
  }
  return problems
}

export const loadDefinitions = Effect.fn('Apps.loadDefinitions')(function* (organizationId: string) {
  const database = yield* Database
  return yield* database.query((db) =>
    db.select().from(objectDefinitions).where(eq(objectDefinitions.organizationId, organizationId)),
  )
})

export const checkManifest = Effect.fn('Apps.checkManifest')(function* (
  organizationId: string,
  raw: unknown,
  current: { appId: string; versions: readonly GymAppVersionRow[] } | null,
) {
  const read = readManifest(raw)
  if (!read.ok) return yield* invalid(read.problems)
  const { manifest } = read
  const problems = historyProblems(manifest, current?.versions ?? [])
  const definitions = yield* loadDefinitions(organizationId)
  const elsewhere = new Set(definitions.flatMap(({ appId, type }) => (appId && appId === current?.appId ? [] : [type])))
  for (const [index, { type }] of manifest.objects.entries()) {
    if (elsewhere.has(type)) problems[`objects.${index}.type`] = ['is already taken']
  }
  if (Object.keys(problems).length > 0) return yield* invalid(problems)

  const others = definitions.filter(
    ({ appId, purpose, archivedAt }) => purpose === 'object' && !archivedAt && !(appId && appId === current?.appId),
  )
  if (others.length + manifest.objects.length > MAX_OBJECTS) {
    return yield* invalid({ objects: [`would give the gym more than ${MAX_OBJECTS} objects`] })
  }
  return manifest
})

export const checkRoomForApp = Effect.fnUntraced(function* (organizationId: string) {
  const database = yield* Database
  const [open] = yield* database.query((db) =>
    db
      .select({ total: count() })
      .from(gymApps)
      .where(and(eq(gymApps.organizationId, organizationId), isNull(gymApps.archivedAt))),
  )
  if ((open?.total ?? 0) >= MAX_APPS) {
    return yield* apiError(422, 'validation_failed', `A gym can have at most ${MAX_APPS} apps.`)
  }
})
