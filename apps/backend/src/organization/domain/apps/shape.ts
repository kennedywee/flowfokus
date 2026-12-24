import type { Permission, Schemas } from '@flowfokus/api'
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { type AppRow, apps, type AppVersionRow, locations, members, products, programs, type StoredManifest } from '../../db/schema.ts'
import { byStaff } from '../events/index.ts'
import { insertEntry, loadObjects } from '../objects/index.ts'
import { freeKey } from '../objects/keys.ts'
import { restoreVersion, retireLive, writeObjects, writeRecordFields } from './apply.ts'
import { listChanges } from './changes.ts'
import { checkManifest, loadDefinitions } from './check.ts'
import { requireWorkingCode } from './code.ts'
import { fitToBusiness, insertVersion, nextNumber } from './draft.ts'
import type { PageReader } from './pages.ts'
import { previewPage } from './previews.ts'
import { type Changes, listChangedPages, listRisks, mergeChanges, readChanges, USUAL } from './shape-changes.ts'
import { type AppActor, isApplied, liveOf, loadOpenApps, type LoadedApp, requireApp, touchApp } from './store.ts'

const findShapeApp = Effect.fn('Shape.findShapeApp')(function* (organizationId: string) {
  const open = yield* loadOpenApps(organizationId)
  // WHY: A business that had a sidebar before shapes keeps it. Its app becomes the shape with the first change.
  const found = open.find(({ app }) => app.purpose === 'business') ?? open.find((loaded) => liveOf(loaded)?.manifest.sidebar)
  return found ? yield* requireApp(organizationId, found.app.id) : null
})

const manifestOf = (loaded: LoadedApp | null): StoredManifest => (loaded && liveOf(loaded)?.manifest) ?? USUAL

// WHY: An undo adds a copy of an old version. Following the copies back to the original lets the next undo go one step further, and leaves out what was undone.
function listStanding({ versions }: LoadedApp): AppVersionRow[] {
  const applied = versions.filter(isApplied).sort((a, b) => b.number - a.number)
  const standing: AppVersionRow[] = []
  let current = applied.find(({ status }) => status === 'live')
  while (current) {
    const { number, restoredFrom } = current
    if (restoredFrom === null) standing.push(current)
    current = applied.find((version) => (restoredFrom === null ? version.number < number : version.number === restoredFrom))
  }
  return standing
}

const previousOf = (loaded: LoadedApp) => listStanding(loaded)[1] ?? null

export const loadStandingVersions = Effect.fn('Shape.loadStandingVersions')(function* (organizationId: string) {
  const loaded = yield* findShapeApp(organizationId)
  return loaded ? listStanding(loaded).map(({ number }) => number) : []
})

const describeChanges = Effect.fnUntraced(function* (organizationId: string, before: StoredManifest, after: StoredManifest) {
  const objects = yield* loadObjects(organizationId)
  return listChanges(before, after, new Map(objects.map(({ definition, entries }) => [definition.type, entries])))
})

export const loadShape = Effect.fn('Shape.loadShape')(function* (organizationId: string) {
  const loaded = yield* findShapeApp(organizationId)
  const previous = loaded && previousOf(loaded)
  const manifest = manifestOf(loaded)
  const shape: Schemas['Shape'] = {
    app_id: loaded?.app.id ?? null,
    revision: loaded?.app.revision ?? null,
    version: (loaded && liveOf(loaded)?.number) ?? null,
    manifest,
    can_undo: previous !== null,
    changes: previous ? yield* describeChanges(organizationId, previous.manifest, manifest) : [],
  }
  return shape
})

const NEEDED = { locations, programs, products, members }

const listMissing = Effect.fnUntraced(function* (organizationId: string) {
  const database = yield* Database
  const missing: Schemas['ShapeState']['missing'] = []
  for (const name of ['locations', 'programs', 'products', 'members'] as const) {
    const table = NEEDED[name]
    const rows = yield* database.query((db) => db.select({ id: table.id }).from(table).where(eq(table.organizationId, organizationId)).limit(1))
    if (rows.length === 0) missing.push(name)
  }
  return missing
})

const isEmptyBusiness = Effect.fnUntraced(function* (organizationId: string, missing: Schemas['ShapeState']['missing']) {
  if (!(['programs', 'products', 'members'] as const).every((name) => missing.includes(name))) return false
  return !(yield* loadOpenApps(organizationId)).some((loaded) => liveOf(loaded))
})

export const loadShapeState = Effect.fn('Shape.loadShapeState')(function* (organizationId: string, permissions: readonly Permission[]) {
  if (!permissions.includes('settings:manage')) return {}
  const loaded = yield* findShapeApp(organizationId)
  const missing = yield* listMissing(organizationId)
  const shape: Schemas['ShapeState'] = {
    revision: loaded?.app.revision ?? null,
    can_undo: loaded !== null && previousOf(loaded) !== null,
    empty: loaded === null && (yield* isEmptyBusiness(organizationId, missing)),
    missing,
  }
  return { shape }
})

const requireRevision = Effect.fnUntraced(function* (organizationId: string, revision: unknown) {
  const loaded = yield* findShapeApp(organizationId)
  if ((loaded?.app.revision ?? null) === revision) return loaded
  return yield* apiError(409, 'version_conflict', 'Someone changed this at the same time. Load it again.')
})

const createShapeApp = Effect.fnUntraced(function* (organizationId: string, nowIso: string) {
  const database = yield* Database
  const slugs = yield* database.query((db) => db.select({ slug: apps.slug }).from(apps).where(eq(apps.organizationId, organizationId)))
  const app = {
    id: crypto.randomUUID(),
    organizationId,
    purpose: 'business' as const,
    slug: freeKey('business', 'business', new Set(slugs.map(({ slug }) => slug))),
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  const [row] = yield* database.query((db) => db.insert(apps).values(app).returning())
  return row as AppRow
})

const addEntries = Effect.fnUntraced(function* (
  { id: appId, organizationId }: AppRow,
  entries: NonNullable<Changes['entries']>,
  { userId, nowIso }: { userId: string; nowIso: string },
) {
  if (entries.length === 0) return
  const definitions = (yield* loadDefinitions(organizationId)).filter((definition) => definition.appId === appId)
  const counts = new Map((yield* loadObjects(organizationId)).map(({ definition, entries: held }) => [definition.id, held]))
  const save = { actor: byStaff(userId), recordedByUserId: userId, nowIso }
  for (const { object_type: type, values } of entries) {
    const definition = definitions.find((candidate) => candidate.type === type && !candidate.archivedAt)
    if (!definition) return yield* apiError(422, 'validation_failed', 'The entries are invalid.', { entries: [`${type} is not an object of the shape`] })
    const held = counts.get(definition.id) ?? 0
    counts.set(definition.id, held + 1)
    yield* insertEntry({ definition, entries: held }, { values }, save)
  }
})

const planChange = Effect.fn('Shape.planChange')(function* (organizationId: string, body: Record<string, unknown>) {
  const loaded = yield* requireRevision(organizationId, body.revision)
  const read = readChanges(body.changes)
  if (!read.ok) return yield* apiError(422, 'validation_failed', 'The change is invalid.', read.problems)
  const { changes } = read
  const before = manifestOf(loaded)
  const merged = mergeChanges(before, changes)
  if (JSON.stringify(merged) === JSON.stringify(before)) {
    return yield* apiError(422, 'validation_failed', 'This changes nothing.')
  }
  const known = new Set(before.objects.map(({ type }) => type))
  const old = changes.entries?.find(({ object_type: type }) => known.has(type))
  if (old) return yield* apiError(422, 'validation_failed', 'The entries are invalid.', { entries: [`${old.object_type} is not new. Add its entries as records`] })
  const manifest = yield* checkManifest(organizationId, merged, loaded && { appId: loaded.app.id, versions: loaded.versions })
  return { loaded, before, manifest, entries: changes.entries ?? [] }
})

const planStart = Effect.fn('Shape.planStart')(function* (organizationId: string, body: Record<string, unknown>) {
  const loaded = yield* requireRevision(organizationId, body.revision)
  const before = manifestOf(loaded)
  const ownId = loaded?.app.id ?? null
  const raw = body.blueprint === null ? USUAL : yield* fitToBusiness(organizationId, body.blueprint, ownId)
  if (!raw.sidebar) return yield* apiError(422, 'validation_failed', 'App is invalid.', { blueprint: ['is an app, not a whole business'] })
  const manifest = yield* checkManifest(organizationId, raw, loaded && { appId: loaded.app.id, versions: loaded.versions })
  return { loaded, before, manifest, entries: [] }
})

const isNewBusiness = Effect.fnUntraced(function* (organizationId: string, loaded: LoadedApp | null) {
  return loaded === null && (yield* isEmptyBusiness(organizationId, yield* listMissing(organizationId)))
})

const planNew = Effect.fn('Shape.planNew')(function* (organizationId: string, body: Record<string, unknown>) {
  const plan = yield* planStart(organizationId, body)
  if (yield* isNewBusiness(organizationId, plan.loaded)) return plan
  return yield* apiError(409, 'version_conflict', 'This business is not empty anymore. Load it again.')
})

type Plan = Effect.Success<ReturnType<typeof planChange>>

const writePlan = Effect.fnUntraced(function* (organizationId: string, { loaded, manifest, entries }: Plan, actor: AppActor, nowIso: string) {
  const applied = { appliedByUserId: actor.userId, appliedAt: nowIso }
  const by = { userId: actor.userId, nowIso }
  const app = loaded?.app ?? (yield* createShapeApp(organizationId, nowIso))
  const versions = loaded?.versions ?? []
  if (versions.length === 0 && manifest !== USUAL && JSON.stringify(manifest) !== JSON.stringify(USUAL)) {
    // WHY: The first undo needs a version to go back to.
    yield* insertVersion(app, { number: 1, status: 'past', source: 'staff', manifest: USUAL, ...applied }, by)
  }
  const target = { app, versions }
  yield* writeObjects(app, manifest.objects, nowIso)
  yield* writeRecordFields(target, manifest, nowIso)
  yield* retireLive(target, nowIso)
  const { versions: written } = yield* requireApp(organizationId, app.id)
  yield* insertVersion(app, { number: nextNumber(written), status: 'live', source: actor.source, manifest, ...applied }, by)
  yield* addEntries(app, entries, by)
  yield* touchApp(app, nowIso, { purpose: 'business', archivedAt: null })
})

const write = <E, R>(plan: (organizationId: string, body: Record<string, unknown>) => Effect.Effect<Plan, E, R>) => {
  const save = Effect.fnUntraced(function* (organizationId: string, body: Record<string, unknown>, actor: AppActor, nowIso: string) {
    yield* writePlan(organizationId, yield* plan(organizationId, body), actor, nowIso)
  }, transact)
  // WHY: Code runs outside the transaction, so the write reads and checks everything again after it.
  return Effect.fnUntraced(function* (organizationId: string, body: Record<string, unknown>, actor: AppActor, nowIso: string) {
    const { manifest } = yield* plan(organizationId, body)
    yield* requireWorkingCode(organizationId, manifest)
    yield* save(organizationId, body, actor, nowIso)
  })
}

export const changeShape = write(planChange)
export const startShape = write(planStart)
export const startNewShape = write(planNew)

const previewOf = Effect.fnUntraced(function* (organizationId: string, { before, manifest, entries }: Plan) {
  const names = new Map(manifest.objects.map(({ type, name }) => [type, name]))
  const added = [...new Set(entries.map(({ object_type: type }) => type))].map(
    (type) => `${entries.filter((entry) => entry.object_type === type).length} × ${names.get(type) ?? type}`,
  )
  return {
    changes: yield* describeChanges(organizationId, before, manifest),
    risks: listRisks(before, manifest),
    entries: added,
    pages: listChangedPages(before, manifest),
  }
})

export const previewChange = Effect.fn('Shape.previewChange')(function* (organizationId: string, changes: unknown) {
  const revision = (yield* findShapeApp(organizationId))?.app.revision ?? null
  const plan = yield* planChange(organizationId, { revision, changes })
  yield* requireWorkingCode(organizationId, plan.manifest)
  return { revision, ...(yield* previewOf(organizationId, plan)) }
})

// WHY: Nothing is saved here. The page shows real records, with the entries that the change would add.
export const previewShapePage = Effect.fn('Shape.previewShapePage')(function* (reader: PageReader, body: Record<string, unknown>) {
  const { organizationId } = reader
  const { loaded, before, manifest, entries } = yield* planChange(organizationId, body)
  const slug = String(body.page)
  const shown = { id: loaded?.app.id ?? null, revision: loaded?.app.revision ?? 0, manifest, added: entries }
  const app = loaded && before.pages.some((page) => page.slug === slug) ? loaded.app.slug : null
  const preview: Schemas['ShapePreview'] = { ...(yield* previewPage(reader, shown, slug)), app }
  return preview
})

export const previewStart = Effect.fn('Shape.previewStart')(function* (organizationId: string, blueprint: string | null) {
  const revision = (yield* findShapeApp(organizationId))?.app.revision ?? null
  const plan = yield* planStart(organizationId, { revision, blueprint })
  const { name, pages, sidebar } = plan.manifest
  const builtIn = sidebar?.groups.flatMap(({ items }) => items.flatMap(({ page, label }) => (page ? [label ?? page.charAt(0).toUpperCase() + page.slice(1)] : []))) ?? []
  const shown = [...pages.map(({ title }) => title), ...builtIn]
  return { revision, isNew: yield* isNewBusiness(organizationId, plan.loaded), name, pages: shown, risks: listRisks(plan.before, plan.manifest) }
})

export const undoShape = Effect.fn('Shape.undoShape')(function* (
  organizationId: string,
  body: Record<string, unknown>,
  actor: AppActor,
  nowIso: string,
) {
  const loaded = yield* requireRevision(organizationId, body.revision)
  const previous = loaded && previousOf(loaded)
  if (!loaded || !previous) return yield* apiError(422, 'validation_failed', 'There is nothing to undo.')
  yield* restoreVersion(organizationId, loaded.app.id, { revision: loaded.app.revision, version: previous.number }, actor, nowIso)
})

