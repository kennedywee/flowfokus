import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { type AppRow, apps, type AppVersionRow, appVersions, type StoredManifest } from '../../db/schema.ts'
import { loadLiveApps } from '../live-apps.ts'
import { freeKey } from '../objects/keys.ts'
import { BLUEPRINTS, fitBlueprint } from './blueprints.ts'
import { checkManifest, checkRoomForApp, loadDefinitions } from './check.ts'
import { requireWorkingCode } from './code.ts'
import { type AppActor, changeVersion, draftOf, isApplied, loadOpenApps, requireAppAt, touchApp } from './store.ts'
import { eq } from 'drizzle-orm'

type NewVersion = Pick<AppVersionRow, 'number' | 'status' | 'source' | 'manifest'> &
  Partial<Pick<AppVersionRow, 'restoredFrom' | 'appliedByUserId' | 'appliedAt'>>

export const nextNumber = (versions: readonly AppVersionRow[]) =>
  Math.max(0, ...versions.map(({ number }) => number)) + 1

export const insertVersion = Effect.fnUntraced(function* (
  app: Pick<AppRow, 'id' | 'organizationId'>,
  version: NewVersion,
  options: { userId: string; nowIso: string },
) {
  const database = yield* Database
  yield* database.query((db) =>
    db.insert(appVersions).values({
      id: crypto.randomUUID(),
      organizationId: app.organizationId,
      appId: app.id,
      createdByUserId: options.userId,
      createdAt: options.nowIso,
      updatedAt: options.nowIso,
      ...version,
    }),
  )
})

// WHY: An app can use the types of its own past versions again, and gets its entries back with them.
const loadTakenTypes = Effect.fnUntraced(function* (organizationId: string, ownId: string | null) {
  const definitions = (yield* loadDefinitions(organizationId)).filter(({ appId }) => !ownId || appId !== ownId)
  const open = (yield* loadOpenApps(organizationId)).filter(({ app }) => app.id !== ownId)
  const planned = open.flatMap(({ versions }) => versions.flatMap(({ manifest }) => manifest.objects))
  return new Set([...definitions, ...planned].map(({ type }) => type))
})

export const fitToBusiness = Effect.fn('Apps.fitToBusiness')(function* (organizationId: string, key: unknown, ownId: string | null) {
  const blueprint = BLUEPRINTS.find((candidate) => candidate.key === key)
  if (!blueprint) return yield* apiError(422, 'validation_failed', 'App is invalid.', { blueprint: ['is not included in the list'] })
  return fitBlueprint(blueprint.manifest, yield* loadTakenTypes(organizationId, ownId))
})

const readStart = Effect.fnUntraced(function* (organizationId: string, body: Record<string, unknown>) {
  if (body.blueprint === undefined) return { manifest: body.manifest, fromBlueprint: false }
  if (body.manifest !== undefined) {
    return yield* apiError(422, 'validation_failed', 'App is invalid.', { blueprint: ['is not included in the list'] })
  }
  const { sidebar, record_pages: pages, look, ...manifest } = yield* fitToBusiness(organizationId, body.blueprint, null)
  const taken = (yield* loadLiveApps(organizationId)).some((app) => app.manifest.sidebar)
  const layout = { ...(sidebar ? { sidebar } : {}), ...(pages ? { record_pages: pages } : {}), ...(look ? { look } : {}) }
  return { manifest: taken ? manifest : { ...manifest, ...layout }, fromBlueprint: true }
})

const readNewApp = Effect.fnUntraced(function* (organizationId: string, body: Record<string, unknown>) {
  const start = yield* readStart(organizationId, body)
  const manifest: StoredManifest = yield* checkManifest(organizationId, start.manifest, null)
  yield* checkRoomForApp(organizationId)
  return { start, manifest }
})

// WHY: Code runs outside the transaction, so each write below checks the request again after it.
const insertApp = Effect.fnUntraced(function* (
  organizationId: string,
  body: Record<string, unknown>,
  actor: AppActor,
  nowIso: string,
) {
  const { start, manifest } = yield* readNewApp(organizationId, body)
  const database = yield* Database
  const slugs = yield* database.query((db) =>
    db.select({ slug: apps.slug }).from(apps).where(eq(apps.organizationId, organizationId)),
  )
  const app = {
    id: crypto.randomUUID(),
    organizationId,
    slug: freeKey(manifest.name, 'app', new Set(slugs.map(({ slug }) => slug))),
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  yield* database.query((db) => db.insert(apps).values(app))
  const source = actor.source === 'staff' && start.fromBlueprint ? 'blueprint' : actor.source
  yield* insertVersion(app, { number: 1, status: 'draft', source, manifest }, { userId: actor.userId, nowIso })
  return app.id
}, transact)

export const createApp = Effect.fn('Apps.createApp')(function* (...input: Parameters<typeof insertApp>) {
  const [organizationId, body] = input
  const { manifest } = yield* readNewApp(organizationId, body)
  yield* requireWorkingCode(organizationId, manifest)
  return yield* insertApp(...input)
})

const readNewDraft = Effect.fnUntraced(function* (organizationId: string, appId: string, body: Record<string, unknown>) {
  const loaded = yield* requireAppAt(organizationId, appId, body.revision)
  if (loaded.app.archivedAt) return yield* apiError(422, 'validation_failed', 'This app is archived. Restore it first.')
  const manifest = yield* checkManifest(organizationId, body.manifest, { appId, versions: loaded.versions })
  return { loaded, manifest }
})

const writeDraft = Effect.fnUntraced(function* (
  organizationId: string,
  appId: string,
  body: Record<string, unknown>,
  actor: AppActor,
  nowIso: string,
) {
  const { loaded, manifest } = yield* readNewDraft(organizationId, appId, body)
  const draft = draftOf(loaded)
  if (draft) {
    const source = actor.source === 'agent' ? 'agent' : draft.source
    yield* changeVersion(draft, { manifest, source, createdByUserId: actor.userId, updatedAt: nowIso })
  } else {
    const version = { number: nextNumber(loaded.versions), status: 'draft', source: actor.source, manifest } as const
    yield* insertVersion(loaded.app, version, { userId: actor.userId, nowIso })
  }
  yield* touchApp(loaded.app, nowIso)
}, transact)

export const saveDraft = Effect.fn('Apps.saveDraft')(function* (...input: Parameters<typeof writeDraft>) {
  const [organizationId, appId, body] = input
  const { manifest } = yield* readNewDraft(organizationId, appId, body)
  yield* requireWorkingCode(organizationId, manifest)
  yield* writeDraft(...input)
})

export const discardDraft = Effect.fn('Apps.discardDraft')(function* (
  organizationId: string,
  appId: string,
  body: Record<string, unknown>,
  nowIso: string,
) {
  const loaded = yield* requireAppAt(organizationId, appId, body.revision)
  const draft = draftOf(loaded)
  if (!draft) return yield* apiError(422, 'validation_failed', 'This app has no draft.')
  yield* changeVersion(draft, { status: 'discarded', updatedAt: nowIso })
  const wasLive = loaded.versions.some(isApplied)
  yield* touchApp(loaded.app, nowIso, wasLive ? {} : { archivedAt: nowIso })
}, transact)
