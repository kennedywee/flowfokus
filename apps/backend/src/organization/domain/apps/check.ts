import { and, count, eq, inArray, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database } from '../../db/client.ts'
import { apps, type AppVersionRow, appVersions, metaobjectDefinitions, products, programs, type StoredManifest } from '../../db/schema.ts'
import { MAX_FIELDS } from '../forms/fields.ts'
import { loadLiveApps } from '../live-apps.ts'
import { MAX_OBJECTS } from '../objects/index.ts'
import { RECORD_NAMES } from './business.ts'
import { readManifest } from './manifest.ts'
import type { Problems } from './parts.ts'
import { isApplied } from './store.ts'

const MAX_APPS = 10

const invalid = (problems: Problems) =>
  apiError(422, 'validation_failed', 'The app would not work like this.', problems)

const describeField = ({ kind, reference_target }: StoredManifest['objects'][number]['fields'][number]) =>
  reference_target ? `${kind} to a ${reference_target}` : kind

const recordKinds = (versions: readonly AppVersionRow[]) =>
  new Map(
    versions
      .filter(isApplied)
      .flatMap(({ manifest: { record_fields: added = {} } }) =>
        RECORD_NAMES.flatMap((record) => (added[record] ?? []).map((field) => [`${record}/${field.id}`, describeField(field)] as const)),
      ),
  )

// WHY: Every app keeps its values in the same row of a record, so a field keeps its kind in all apps, past and present.
const checkRecordKinds = Effect.fnUntraced(function* (organizationId: string, manifest: StoredManifest, problems: Problems) {
  const database = yield* Database
  const versions = yield* database.query((db) => db.select().from(appVersions).where(eq(appVersions.organizationId, organizationId)))
  const known = recordKinds(versions)
  for (const record of RECORD_NAMES) {
    for (const [index, field] of (manifest.record_fields?.[record] ?? []).entries()) {
      const before = known.get(`${record}/${field.id}`)
      if (before && before !== describeField(field)) {
        problems[`record_fields.${record}.${index}.kind`] = [`was ${before} before. Add a new field instead`]
      }
    }
  }
})

function historyProblems(manifest: StoredManifest, versions: readonly AppVersionRow[]): Problems {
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

const PRIVATE_FACTS: ReadonlySet<string> = new Set(['member_name', 'program_name'])

const privateFills = ({ objects }: StoredManifest) =>
  objects.flatMap(({ type, automations = [] }) =>
    automations.flatMap(({ adds = [] }) => adds.flatMap((fill) => ('from' in fill && PRIVATE_FACTS.has(fill.from) ? [`${type}/${fill.field}`] : []))),
  )

// WHY: An automation copies these names into plain text, and the text stays in the entries after the automation is gone.
function publicNameProblems(manifest: StoredManifest, versions: readonly AppVersionRow[]): Problems {
  const named = new Set([manifest, ...versions.filter(isApplied).map((version) => version.manifest)].flatMap(privateFills))
  const problems: Problems = {}
  for (const [p, { object_type, columns }] of (manifest.site_pages ?? []).entries()) {
    for (const [index, column] of columns.entries()) {
      if (named.has(`${object_type}/${column}`)) {
        problems[`site_pages.${p}.columns.${index}`] = ['holds names that an automation filled in, so it cannot be public']
      }
    }
  }
  return problems
}

export const loadDefinitions = Effect.fn('Apps.loadDefinitions')(function* (organizationId: string) {
  const database = yield* Database
  return yield* database.query((db) =>
    db.select().from(metaobjectDefinitions).where(eq(metaobjectDefinitions.organizationId, organizationId)),
  )
})

const checkShared = Effect.fnUntraced(function* (
  organizationId: string,
  manifest: StoredManifest,
  appId: string | null,
  problems: Problems,
) {
  if (!manifest.sidebar && !manifest.record_fields) return
  const others = (yield* loadLiveApps(organizationId)).filter((app) => app.appId !== appId)
  const sidebar = manifest.sidebar && others.find((app) => app.manifest.sidebar)
  if (sidebar) problems.sidebar = [`is set by the app ${sidebar.manifest.name} already`]
  if (!manifest.record_fields) return
  yield* checkRecordKinds(organizationId, manifest, problems)
  const definitions = yield* loadDefinitions(organizationId)
  for (const record of RECORD_NAMES) {
    const added = manifest.record_fields?.[record] ?? []
    if (added.length === 0) continue
    const current = definitions.find(({ type }) => type === `$${record}`)?.fields ?? []
    const own = ((yield* loadOwnFields(organizationId, appId))?.[record] ?? []).map(({ id }) => id)
    const taken = new Set(current.map(({ id }) => id).filter((id) => !own.includes(id)))
    for (const [index, { id }] of added.entries()) {
      if (taken.has(id)) problems[`record_fields.${record}.${index}.id`] = ['is already taken']
    }
    if (taken.size + added.length > MAX_FIELDS) {
      problems[`record_fields.${record}`] = [`would give a ${record} more than ${MAX_FIELDS} fields`]
    }
  }
})

const loadOwnFields = Effect.fnUntraced(function* (organizationId: string, appId: string | null) {
  return (yield* loadLiveApps(organizationId)).find((app) => app.appId === appId)?.manifest.record_fields
})

const checkPicks = Effect.fnUntraced(function* (organizationId: string, { objects }: StoredManifest, problems: Problems) {
  const database = yield* Database
  for (const [o, { automations = [] }] of objects.entries()) {
    for (const [a, { start }] of automations.entries()) {
      const part = start.kind === 'sale.paid' ? 'products' : 'programs'
      const ids = start.kind === 'sale.paid' ? start.products : start.kind === 'booking.confirmed' || start.kind === 'booking.cancelled' ? start.programs : undefined
      if (!ids) continue
      const table = part === 'products' ? products : programs
      const found = yield* database.query((db) =>
        db.select({ id: table.id }).from(table).where(and(eq(table.organizationId, organizationId), inArray(table.id, ids))),
      )
      for (const [index, id] of ids.entries()) {
        if (!found.some((row) => row.id === id)) problems[`objects.${o}.automations.${a}.start.${part}.${index}`] = ['was not found']
      }
    }
  }
})

export const checkManifest = Effect.fn('Apps.checkManifest')(function* (
  organizationId: string,
  raw: unknown,
  current: { appId: string; versions: readonly AppVersionRow[] } | null,
) {
  const read = readManifest(raw)
  if (!read.ok) return yield* invalid(read.problems)
  const { manifest } = read
  const versions = current?.versions ?? []
  const problems = { ...historyProblems(manifest, versions), ...publicNameProblems(manifest, versions) }
  const definitions = yield* loadDefinitions(organizationId)
  const elsewhere = new Set(definitions.flatMap(({ appId, type }) => (appId && appId === current?.appId ? [] : [type])))
  for (const [index, { type }] of manifest.objects.entries()) {
    if (elsewhere.has(type)) problems[`objects.${index}.type`] = ['is already taken']
  }
  yield* checkShared(organizationId, manifest, current?.appId ?? null, problems)
  yield* checkPicks(organizationId, manifest, problems)
  if (Object.keys(problems).length > 0) return yield* invalid(problems)

  const others = definitions.filter(
    ({ appId, kind, archivedAt }) => kind === 'custom' && !archivedAt && !(appId && appId === current?.appId),
  )
  if (others.length + manifest.objects.length > MAX_OBJECTS) {
    return yield* invalid({ objects: [`would give the business more than ${MAX_OBJECTS} objects`] })
  }
  return manifest
})

export const checkRoomForApp = Effect.fnUntraced(function* (organizationId: string) {
  const database = yield* Database
  const [open] = yield* database.query((db) =>
    db
      .select({ total: count() })
      .from(apps)
      .where(and(eq(apps.organizationId, organizationId), eq(apps.purpose, 'app'), isNull(apps.archivedAt))),
  )
  if ((open?.total ?? 0) >= MAX_APPS) {
    return yield* apiError(422, 'validation_failed', `A business can have at most ${MAX_APPS} apps.`)
  }
})
