import { and, asc, eq, isNotNull, isNull, max } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import {
  automations,
  automationVersions,
  type MetaobjectDefinitionRow,
  type StoredAutomation,
  type StoredGraph,
} from '../../db/schema.ts'
import { describeAutomation } from './logic.ts'

export interface LiveAutomation {
  automation: StoredAutomation
  rowId: string
  versionId: string
}

const ENTRY_STARTS = new Set(['date', 'added', 'changed'])
const triggerOf = (kind: string) => (ENTRY_STARTS.has(kind) ? `entry.${kind}` : kind)

function toGraph({ start: { kind, ...settings }, action, match, adds = [] }: StoredAutomation): StoredGraph {
  return {
    nodes: [
      { id: 'start', kind: 'trigger', settings: { ...settings, type: triggerOf(kind) } },
      action === undefined
        ? { id: 'step', kind: 'add_entry', settings: { adds } }
        : { id: 'step', kind: 'run_action', settings: { action, ...(match === undefined ? {} : { match }) } },
    ],
    edges: [{ from: 'start', to: 'step' }],
  }
}

function toAutomation(id: string, { nodes }: StoredGraph): StoredAutomation[] {
  const trigger = nodes.find((node) => node.kind === 'trigger')
  const step = nodes.find((node) => node.kind !== 'trigger')
  if (!trigger || !step) return []
  const { type, ...settings } = trigger.settings
  const start = { ...settings, kind: type.replace(/^entry\./, '') } as StoredAutomation['start']
  return [{ id, start, ...step.settings }]
}

export const loadLiveAutomations = Effect.fn('Objects.loadLiveAutomations')(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({
        rowId: automations.id,
        metaobjectId: automations.metaobjectId,
        key: automations.key,
        versionId: automationVersions.id,
        graph: automationVersions.graph,
      })
      .from(automations)
      .innerJoin(
        automationVersions,
        and(
          eq(automationVersions.organizationId, organizationId),
          eq(automationVersions.automationId, automations.id),
          eq(automationVersions.status, 'live'),
        ),
      )
      .where(and(eq(automations.organizationId, organizationId), isNotNull(automations.appId), isNull(automations.archivedAt)))
      .orderBy(asc(automations.position), asc(automations.id)),
  )
  const found = new Map<string, LiveAutomation[]>()
  for (const { metaobjectId, key, rowId, versionId, graph } of rows) {
    if (metaobjectId === null || key === null) continue
    const loaded = toAutomation(key, graph).map((automation) => ({ automation, rowId, versionId }))
    found.set(metaobjectId, [...(found.get(metaobjectId) ?? []), ...loaded])
  }
  return found
})

type Owner = Pick<MetaobjectDefinitionRow, 'id' | 'organizationId' | 'fields' | 'actions'> & { appId: string }

const publish = Effect.fnUntraced(function* (organizationId: string, automationId: string, graph: StoredGraph, nowIso: string) {
  const database = yield* Database
  const own = and(eq(automationVersions.organizationId, organizationId), eq(automationVersions.automationId, automationId))
  const [last] = yield* database.query((db) => db.select({ number: max(automationVersions.number) }).from(automationVersions).where(own))
  const version = { id: crypto.randomUUID(), organizationId, automationId, number: (last?.number ?? 0) + 1, graph }
  yield* database.batch((db) => [
    db.update(automationVersions).set({ status: 'past', updatedAt: nowIso }).where(and(own, eq(automationVersions.status, 'live'))),
    db.insert(automationVersions).values({ ...version, status: 'live', publishedAt: nowIso, createdAt: nowIso, updatedAt: nowIso }),
  ])
})

export const replaceAutomations = Effect.fn('Objects.replaceAutomations')(function* (
  definition: Owner,
  wanted: readonly StoredAutomation[],
  nowIso: string,
) {
  const { id: metaobjectId, organizationId, appId } = definition
  const database = yield* Database
  const own = and(eq(automations.organizationId, organizationId), eq(automations.metaobjectId, metaobjectId), isNotNull(automations.appId))
  const rows = yield* database.query((db) =>
    db
      .select({ id: automations.id, key: automations.key, graph: automationVersions.graph })
      .from(automations)
      .leftJoin(automationVersions, and(eq(automationVersions.automationId, automations.id), eq(automationVersions.status, 'live')))
      .where(own),
  )
  yield* database.query((db) => db.update(automations).set({ archivedAt: nowIso, updatedAt: nowIso }).where(and(own, isNull(automations.archivedAt))))
  for (const [position, automation] of wanted.entries()) {
    const existing = rows.find(({ key }) => key === automation.id)
    const id = existing?.id ?? crypto.randomUUID()
    const graph = toGraph(automation)
    const shape = {
      position,
      name: describeAutomation(definition, automation),
      trigger: triggerOf(automation.start.kind),
      archivedAt: null,
      updatedAt: nowIso,
    }
    yield* database.query((db) =>
      existing
        ? db.update(automations).set(shape).where(and(own, eq(automations.id, id)))
        : db.insert(automations).values({ id, organizationId, appId, metaobjectId, key: automation.id, enabledAt: nowIso, createdAt: nowIso, ...shape }),
    )
    if (JSON.stringify(existing?.graph) !== JSON.stringify(graph)) yield* publish(organizationId, id, graph, nowIso)
  }
})
