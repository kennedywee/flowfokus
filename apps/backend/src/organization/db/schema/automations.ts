import type { Schemas } from '@flowfokus/api'
import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { apps } from './apps.ts'
import { members } from './core.ts'
import { metaobjectDefinitions, metaobjectEntries } from './metaobjects.ts'
import { AUTOMATION_RUN_STATUSES, AUTOMATION_STEP_STATUSES, AUTOMATION_VERSION_STATUSES } from './types.ts'

type AppNode =
  | { id: string; kind: 'trigger'; settings: { type: string } & Record<string, unknown> }
  | { id: string; kind: 'run_action'; settings: { action: string; match?: string } }
  | { id: string; kind: 'add_entry'; settings: { adds: Schemas['AppFill'][] } }

export interface AppGraph {
  nodes: AppNode[]
  edges: { from: string; to: string }[]
}

export type StoredGraph = AppGraph | Schemas['AutomationGraph']

type StepKind = Exclude<Schemas['AutomationNode']['kind'], 'trigger'>

export interface StepOutput {
  answer?: 'yes' | 'no'
  email?: { subject: string; body: string }
}

export const automations = sqliteTable(
  'automations',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    appId: text('app_id').references(() => apps.id),
    metaobjectId: text('metaobject_id').references(() => metaobjectDefinitions.id),
    key: text('key'),
    position: integer('position').notNull().default(0),
    name: text('name').notNull(),
    trigger: text('trigger'),
    revision: integer('revision').notNull().default(1),
    enabledAt: text('enabled_at'),
    archivedAt: text('archived_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('automations_metaobject_key_unique').on(table.metaobjectId, table.key),
    index('index_automations_trigger').on(table.trigger),
  ],
)

export const automationVersions = sqliteTable(
  'automation_versions',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    automationId: text('automation_id').notNull().references(() => automations.id),
    number: integer('number').notNull(),
    status: text('status', { enum: AUTOMATION_VERSION_STATUSES }).notNull(),
    graph: text('graph', { mode: 'json' }).$type<StoredGraph>().notNull(),
    createdByUserId: text('created_by_user_id'),
    publishedAt: text('published_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('automation_versions_number_unique').on(table.automationId, table.number),
    uniqueIndex('index_automation_versions_draft').on(table.automationId).where(sql`${table.status} = 'draft'`),
    uniqueIndex('index_automation_versions_live').on(table.automationId).where(sql`${table.status} = 'live'`),
  ],
)

export const automationRuns = sqliteTable(
  'automation_runs',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    automationId: text('automation_id').notNull().references(() => automations.id),
    versionId: text('version_id').notNull().references(() => automationVersions.id),
    memberId: text('member_id').references(() => members.id),
    subjectId: text('subject_id').notNull(),
    entryId: text('entry_id').references(() => metaobjectEntries.id),
    runKey: text('run_key').notNull(),
    dueOn: text('due_on'),
    name: text('name').notNull(),
    facts: text('facts', { mode: 'json' }).$type<Record<string, string>>().notNull().default({}),
    status: text('status', { enum: AUTOMATION_RUN_STATUSES }).notNull(),
    error: text('error'),
    createdAt: text('created_at').notNull(),
    finishedAt: text('finished_at'),
  },
  (table) => [
    unique('automation_runs_key_unique').on(table.automationId, table.subjectId, table.runKey),
    index('index_automation_runs_recent').on(table.automationId, table.createdAt),
  ],
)

export const automationRunSteps = sqliteTable(
  'automation_run_steps',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    runId: text('run_id').notNull().references(() => automationRuns.id),
    nodeId: text('node_id').notNull(),
    position: integer('position').notNull(),
    kind: text('kind').$type<StepKind>().notNull(),
    status: text('status', { enum: AUTOMATION_STEP_STATUSES }).notNull(),
    reason: text('reason'),
    output: text('output', { mode: 'json' }).$type<StepOutput>().notNull().default({}),
    continuesAt: text('continues_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [unique('automation_run_steps_node_unique').on(table.runId, table.nodeId)],
)

export type AutomationRow = typeof automations.$inferSelect
export type AutomationRunRow = typeof automationRuns.$inferSelect
