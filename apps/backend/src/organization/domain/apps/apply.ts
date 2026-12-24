import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { type AppRow, metaobjectDefinitions, type StoredManifest } from '../../db/schema.ts'
import { loadLiveApps } from '../live-apps.ts'
import { replaceAutomations, replaceRecordFields, scheduleAutomations } from '../objects/index.ts'
import { RECORD_NAMES } from './business.ts'
import { checkManifest, checkRoomForApp, loadDefinitions } from './check.ts'
import { toStoredFields } from './fields.ts'
import { insertVersion, nextNumber } from './draft.ts'
import {
  type AppActor,
  changeVersion,
  draftOf,
  isApplied,
  lastLiveOf,
  type LoadedApp,
  requireAppAt,
  touchApp,
} from './store.ts'

const requirePerson = ({ source }: AppActor) =>
  source === 'staff' ? Effect.void : Effect.fail(apiError(403, 'forbidden', 'Only a person can change what is live.'))

export const writeObjects = Effect.fnUntraced(function* (
  { id: appId, organizationId }: AppRow,
  objects: StoredManifest['objects'],
  nowIso: string,
) {
  const owned = (yield* loadDefinitions(organizationId)).filter((definition) => definition.appId === appId)
  const database = yield* Database
  for (const { type, name, fields, rules = [], actions = [], automations = [] } of objects) {
    const existing = owned.find((definition) => definition.type === type)
    const id = existing?.id ?? crypto.randomUUID()
    const shape = { name, fields: toStoredFields(fields), rules, actions, archivedAt: null, updatedAt: nowIso }
    yield* database.query((db) =>
      existing
        ? db.update(metaobjectDefinitions).set(shape).where(and(eq(metaobjectDefinitions.organizationId, organizationId), eq(metaobjectDefinitions.id, id)))
        : db.insert(metaobjectDefinitions).values({
            id,
            organizationId,
            appId,
            kind: 'custom',
            type,
            createdAt: nowIso,
            ...shape,
          }),
    )
    yield* replaceAutomations({ id, organizationId, appId, fields: shape.fields, actions }, automations, nowIso)
    yield* scheduleAutomations({ id, organizationId }, automations, nowIso)
  }
  const kept = new Set(objects.map(({ type }) => type))
  for (const definition of owned) {
    if (kept.has(definition.type) || definition.archivedAt) continue
    yield* replaceAutomations({ ...definition, appId }, [], nowIso)
    yield* database.query((db) =>
      db
        .update(metaobjectDefinitions)
        .set({ archivedAt: nowIso, updatedAt: nowIso })
        .where(and(eq(metaobjectDefinitions.organizationId, organizationId), eq(metaobjectDefinitions.id, definition.id))),
    )
  }
})

export const writeRecordFields = Effect.fnUntraced(function* (loaded: LoadedApp, manifest: StoredManifest | null, nowIso: string) {
  const { id: appId, organizationId } = loaded.app
  const others = (yield* loadLiveApps(organizationId)).filter((app) => app.appId !== appId)
  for (const record of RECORD_NAMES) {
    const added = toStoredFields(manifest?.record_fields?.[record] ?? [])
    const before = loaded.versions.filter(isApplied).flatMap((version) => version.manifest.record_fields?.[record] ?? [])
    if (added.length + before.length === 0) continue
    const theirs = new Set(others.flatMap((app) => (app.manifest.record_fields?.[record] ?? []).map(({ id }) => id)))
    const mine = new Set([...added, ...before].map(({ id }) => id).filter((id) => !theirs.has(id)))
    yield* replaceRecordFields(organizationId, record, { drop: mine, add: added }, nowIso)
  }
})

export const retireLive = Effect.fnUntraced(function* (loaded: LoadedApp, nowIso: string) {
  const live = lastLiveOf(loaded)
  if (live) yield* changeVersion(live, { status: 'past', updatedAt: nowIso })
})

export const applyDraft = Effect.fn('Apps.applyDraft')(function* (
  organizationId: string,
  appId: string,
  body: Record<string, unknown>,
  actor: AppActor,
  nowIso: string,
) {
  yield* requirePerson(actor)
  const loaded = yield* requireAppAt(organizationId, appId, body.revision)
  const draft = draftOf(loaded)
  if (!draft) return yield* apiError(422, 'validation_failed', 'This app has no draft.')
  const manifest = yield* checkManifest(organizationId, draft.manifest, { appId, versions: loaded.versions })
  yield* writeObjects(loaded.app, manifest.objects, nowIso)
  yield* writeRecordFields(loaded, manifest, nowIso)
  yield* retireLive(loaded, nowIso)
  const number = nextNumber(loaded.versions.filter(({ id }) => id !== draft.id))
  yield* changeVersion(draft, {
    number,
    status: 'live',
    appliedByUserId: actor.userId,
    appliedAt: nowIso,
    updatedAt: nowIso,
  })
  yield* touchApp(loaded.app, nowIso)
}, transact)

export const restoreVersion = Effect.fn('Apps.restoreVersion')(function* (
  organizationId: string,
  appId: string,
  body: Record<string, unknown>,
  actor: AppActor,
  nowIso: string,
) {
  yield* requirePerson(actor)
  const loaded = yield* requireAppAt(organizationId, appId, body.revision)
  const target = loaded.versions.find((version) => version.number === body.version && isApplied(version))
  if (!target) return yield* apiError(404, 'not_found', 'The record was not found.')
  const { archivedAt } = loaded.app
  if (target.status === 'live' && !archivedAt) {
    return yield* apiError(422, 'validation_failed', 'This version is live already.')
  }
  if (archivedAt) yield* checkRoomForApp(organizationId)
  const manifest = yield* checkManifest(organizationId, target.manifest, { appId, versions: loaded.versions })
  yield* writeObjects(loaded.app, manifest.objects, nowIso)
  yield* writeRecordFields(loaded, manifest, nowIso)
  yield* retireLive(loaded, nowIso)
  yield* insertVersion(
    loaded.app,
    {
      number: nextNumber(loaded.versions),
      status: 'live',
      source: 'staff',
      manifest,
      restoredFrom: target.number,
      appliedByUserId: actor.userId,
      appliedAt: nowIso,
    },
    { userId: actor.userId, nowIso },
  )
  yield* touchApp(loaded.app, nowIso, { archivedAt: null })
}, transact)

export const archiveApp = Effect.fn('Apps.archiveApp')(function* (
  organizationId: string,
  appId: string,
  body: Record<string, unknown>,
  actor: AppActor,
  nowIso: string,
) {
  yield* requirePerson(actor)
  const loaded = yield* requireAppAt(organizationId, appId, body.revision)
  if (loaded.app.archivedAt) return
  if (loaded.app.purpose === 'business') {
    return yield* apiError(422, 'validation_failed', 'This is the shape of the business. Undo its changes, or start again.')
  }
  const draft = draftOf(loaded)
  if (draft) yield* changeVersion(draft, { status: 'discarded', updatedAt: nowIso })
  yield* writeObjects(loaded.app, [], nowIso)
  yield* writeRecordFields(loaded, null, nowIso)
  yield* touchApp(loaded.app, nowIso, { archivedAt: nowIso })
}, transact)
