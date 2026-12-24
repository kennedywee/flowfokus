import type { Schemas } from '@flowfokus/api'
import { and, asc, desc, eq, isNull } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { type AutomationRow, automationRuns, automations, automationVersions, products, programs } from '../../db/schema.ts'
import { enqueueJob, removeJob } from '../../jobs/queue.ts'
import { loadObjects } from '../objects/index.ts'
import type { Business } from './facts.ts'
import { findProblems, type Graph, readGraph, triggerNode } from './graph.ts'
import { stopRuns } from './runs.ts'
import { isDaily, nextTime } from './time.ts'

const MAX_AUTOMATIONS = 50
const MAX_NAME = 100

type Trigger = Schemas['AutomationTrigger']
type Body = Record<string, unknown>
type Version = Omit<typeof automationVersions.$inferSelect, 'graph'> & { graph: Graph }

const FIRST_TRIGGER: Trigger = { type: 'member.created' }

const isOwn = ({ id, organizationId }: Pick<AutomationRow, 'id' | 'organizationId'>) =>
  and(eq(automations.organizationId, organizationId), eq(automations.id, id), isNull(automations.appId))

const loadRows = Effect.fnUntraced(function* (organizationId: string) {
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select()
      .from(automations)
      .where(and(eq(automations.organizationId, organizationId), isNull(automations.appId), isNull(automations.archivedAt)))
      .orderBy(asc(automations.name), asc(automations.id)),
  )
})

const loadVersions = Effect.fnUntraced(function* ({ id, organizationId }: AutomationRow) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(automationVersions)
      .where(and(eq(automationVersions.organizationId, organizationId), eq(automationVersions.automationId, id)))
      .orderBy(desc(automationVersions.number)),
  )
  // WHY: Only the graphs of apps have another shape, and an automation of an app never gets here.
  return rows as Version[]
})

const loadLastRun = Effect.fnUntraced(function* ({ id, organizationId }: AutomationRow) {
  const database = yield* Database
  const [run] = yield* database.query((db) =>
    db
      .select({ status: automationRuns.status, at: automationRuns.createdAt })
      .from(automationRuns)
      .where(and(eq(automationRuns.organizationId, organizationId), eq(automationRuns.automationId, id)))
      .orderBy(desc(automationRuns.createdAt), desc(automationRuns.id))
      .limit(1),
  )
  return run ?? null
})

const summarize = Effect.fnUntraced(function* (row: AutomationRow, versions: readonly Version[]) {
  const live = versions.find(({ status }) => status === 'live')
  const draft = versions.find(({ status }) => status === 'draft')
  const graph = (live ?? draft)?.graph
  const summary: Schemas['AutomationSummary'] = {
    id: row.id,
    name: row.name,
    trigger: (graph && triggerNode(graph)?.settings) ?? FIRST_TRIGGER,
    enabled: row.enabledAt !== null,
    published: live !== undefined,
    has_draft: draft !== undefined,
    revision: row.revision,
    last_run: yield* loadLastRun(row),
    updated_at: row.updatedAt,
  }
  return { summary, live, draft }
})

export const loadAutomations = Effect.fn('Automations.loadAll')(function* (organizationId: string) {
  const rows = yield* loadRows(organizationId)
  return yield* Effect.forEach(rows, (row) =>
    loadVersions(row).pipe(
      Effect.flatMap((versions) => summarize(row, versions)),
      Effect.map(({ summary }) => summary),
    ),
  )
})

const requireRow = Effect.fnUntraced(function* (organizationId: string, id: string) {
  const row = (yield* loadRows(organizationId)).find((candidate) => candidate.id === id)
  return row ?? (yield* apiError(404, 'not_found', 'The record was not found.'))
})

const requireRowAt = Effect.fnUntraced(function* (organizationId: string, id: string, revision: unknown) {
  const row = yield* requireRow(organizationId, id)
  if (row.revision === revision) return row
  return yield* apiError(409, 'version_conflict', 'Someone changed this automation. Load it again.')
})

const loadProblems = Effect.fnUntraced(function* (organizationId: string, graph: Graph) {
  const database = yield* Database
  const memberships = yield* database.query((db) =>
    db.select({ id: products.id }).from(products).where(and(eq(products.organizationId, organizationId), eq(products.kind, 'membership'))),
  )
  const known = yield* database.query((db) => db.select({ id: programs.id }).from(programs).where(eq(programs.organizationId, organizationId)))
  const objects = (yield* loadObjects(organizationId)).map(({ definition }) => definition)
  return findProblems(graph, {
    objects: objects.filter(({ appId }) => appId === null),
    productIds: new Set(memberships.map(({ id }) => id)),
    programIds: new Set(known.map(({ id }) => id)),
  })
})

export const loadAutomation = Effect.fn('Automations.load')(function* (organizationId: string, id: string) {
  const row = yield* requireRow(organizationId, id)
  const { summary, live, draft } = yield* summarize(row, yield* loadVersions(row))
  const detail: Schemas['AutomationDetail'] = {
    automation: summary,
    live: live?.graph ?? null,
    draft: draft?.graph ?? null,
    problems: draft ? yield* loadProblems(organizationId, draft.graph) : [],
  }
  return detail
})

const change = Effect.fnUntraced(function* (row: AutomationRow, next: Partial<AutomationRow>, nowIso: string) {
  const database = yield* Database
  yield* database.query((db) =>
    db.update(automations).set({ ...next, revision: row.revision + 1, updatedAt: nowIso }).where(isOwn(row)),
  )
})

const readName = Effect.fnUntraced(function* (raw: unknown) {
  const name = Predicate.isString(raw) ? raw.trim().replace(/\s+/g, ' ') : ''
  if (name && name.length <= MAX_NAME) return name
  const problem = name ? `is too long (maximum is ${MAX_NAME} characters)` : "can't be blank"
  return yield* apiError(422, 'validation_failed', 'Automation is invalid.', { name: [problem] })
})

interface Actor {
  userId: string
  nowIso: string
}

const insertDraft = Effect.fnUntraced(function* (
  { id: automationId, organizationId }: Pick<AutomationRow, 'id' | 'organizationId'>,
  number: number,
  graph: Graph,
  { userId, nowIso }: Actor,
) {
  const version = { id: crypto.randomUUID(), organizationId, automationId, number, graph, createdByUserId: userId }
  const database = yield* Database
  yield* database.query((db) =>
    db.insert(automationVersions).values({ ...version, status: 'draft', createdAt: nowIso, updatedAt: nowIso }),
  )
})

export const createAutomation = Effect.fn('Automations.create')(function* (organizationId: string, body: Body, actor: Actor) {
  const name = yield* readName(body.name)
  if ((yield* loadRows(organizationId)).length >= MAX_AUTOMATIONS) {
    return yield* apiError(422, 'validation_failed', `A business can have at most ${MAX_AUTOMATIONS} automations.`)
  }
  const { nowIso } = actor
  const row = { id: crypto.randomUUID(), organizationId, name, createdAt: nowIso, updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) => db.insert(automations).values(row))
  yield* insertDraft(row, 1, { nodes: [{ id: 'trigger', kind: 'trigger', settings: FIRST_TRIGGER }], edges: [] }, actor)
  return row.id
}, transact)

export const saveDraft = Effect.fn('Automations.saveDraft')(function* (organizationId: string, id: string, body: Body, actor: Actor) {
  const row = yield* requireRowAt(organizationId, id, body.revision)
  const name = yield* readName(body.name)
  const read = readGraph(body.graph)
  if (!read.ok) return yield* apiError(422, 'validation_failed', 'Automation is invalid.', { graph: [read.problem] })
  const versions = yield* loadVersions(row)
  const draft = versions.find(({ status }) => status === 'draft')
  if (draft) {
    const database = yield* Database
    yield* database.query((db) =>
      db
        .update(automationVersions)
        .set({ graph: read.graph, updatedAt: actor.nowIso })
        .where(and(eq(automationVersions.organizationId, organizationId), eq(automationVersions.id, draft.id))),
    )
  } else {
    yield* insertDraft(row, (versions[0]?.number ?? 0) + 1, read.graph, actor)
  }
  yield* change(row, { name }, actor.nowIso)
}, transact)

const schedule = Effect.fnUntraced(function* ({ id }: AutomationRow, trigger: Trigger, business: Business, nowIso: string) {
  if (!isDaily(trigger)) return yield* removeJob('start_automation', id)
  const runAt = nextTime(nowIso, trigger.time, business.timezone)
  yield* enqueueJob(business.id, { kind: 'start_automation', subjectId: id, runAt }, nowIso)
})

export const publishDraft = Effect.fn('Automations.publish')(function* (business: Business, id: string, body: Body, { nowIso }: Actor) {
  const row = yield* requireRowAt(business.id, id, body.revision)
  const versions = yield* loadVersions(row)
  const draft = versions.find(({ status }) => status === 'draft')
  const trigger = draft && triggerNode(draft.graph)?.settings
  if (!draft || !trigger) return yield* apiError(422, 'validation_failed', 'This automation has no draft.')
  const problems = yield* loadProblems(business.id, draft.graph)
  if (problems.length > 0) {
    const details = new Map<string, string[]>()
    for (const { node_id: node, message } of problems) details.set(node, [...(details.get(node) ?? []), message])
    return yield* apiError(422, 'validation_failed', 'This automation is not finished.', Object.fromEntries(details))
  }
  const database = yield* Database
  const own = and(eq(automationVersions.organizationId, business.id), eq(automationVersions.automationId, id))
  yield* database.batch((db) => [
    db.update(automationVersions).set({ status: 'past', updatedAt: nowIso }).where(and(own, eq(automationVersions.status, 'live'))),
    db.update(automationVersions).set({ status: 'live', publishedAt: nowIso, updatedAt: nowIso }).where(and(own, eq(automationVersions.id, draft.id))),
  ])
  yield* change(row, { trigger: trigger.type }, nowIso)
  if (row.enabledAt !== null) yield* schedule(row, trigger, business, nowIso)
}, transact)

export const switchAutomation = Effect.fn('Automations.switch')(function* (business: Business, id: string, body: Body, { nowIso }: Actor) {
  const row = yield* requireRowAt(business.id, id, body.revision)
  if (!Predicate.isBoolean(body.enabled)) {
    return yield* apiError(422, 'validation_failed', 'Automation is invalid.', { enabled: ['must be true or false'] })
  }
  if (body.enabled === (row.enabledAt !== null)) return
  if (!body.enabled) {
    yield* stopRuns(row, nowIso)
    yield* removeJob('start_automation', id)
    return yield* change(row, { enabledAt: null }, nowIso)
  }
  const live = (yield* loadVersions(row)).find(({ status }) => status === 'live')
  const trigger = live && triggerNode(live.graph)?.settings
  if (!trigger) return yield* apiError(422, 'validation_failed', 'Publish this automation before you turn it on.')
  yield* change(row, { enabledAt: nowIso }, nowIso)
  yield* schedule(row, trigger, business, nowIso)
}, transact)

export const archiveAutomation = Effect.fn('Automations.archive')(function* (business: Business, id: string, body: Body, { nowIso }: Actor) {
  const row = yield* requireRowAt(business.id, id, body.revision)
  yield* stopRuns(row, nowIso)
  yield* removeJob('start_automation', id)
  yield* change(row, { enabledAt: null, archivedAt: nowIso }, nowIso)
}, transact)
