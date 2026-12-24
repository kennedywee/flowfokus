import type { Schemas } from '@flowfokus/api'
import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import { apps } from './apps.ts'
import { FORM_ASKED, METAOBJECT_LINK_TARGETS, METAOBJECT_KINDS } from './types.ts'

export type StoredField = Schemas['FormField']
export type StoredValues = Schemas['FormValues']
export type StoredRule = Schemas['AppRule']
export type StoredAction = Schemas['AppAction']
export type StoredAutomation = Schemas['AppAutomation']

export const metaobjectDefinitions = sqliteTable(
  'metaobject_definitions',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    appId: text('app_id').references(() => apps.id),
    kind: text('kind', { enum: METAOBJECT_KINDS }).notNull().default('form'),
    type: text('type').notNull().default(''),
    name: text('name').notNull(),
    body: text('body'),
    asked: text('asked', { enum: FORM_ASKED }).notNull().default('never'),
    onNewMember: integer('on_new_member', { mode: 'boolean' }).notNull().default(false),
    programIds: text('program_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
    fields: text('fields', { mode: 'json' }).$type<StoredField[]>().notNull(),
    rules: text('rules', { mode: 'json' }).$type<StoredRule[]>().notNull().default([]),
    actions: text('actions', { mode: 'json' }).$type<StoredAction[]>().notNull().default([]),
    automations: text('automations', { mode: 'json' }).$type<StoredAutomation[]>().notNull().default([]),
    sectionOrder: text('section_order', { mode: 'json' }).$type<string[]>().notNull().default([]),
    archivedAt: text('archived_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [unique('metaobject_definitions_org_type_unique').on(table.organizationId, table.type)],
)

export const metaobjectEntries = sqliteTable(
  'metaobject_entries',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    definitionId: text('definition_id').notNull().references(() => metaobjectDefinitions.id),
    handle: text('handle'),
    name: text('name').notNull(),
    body: text('body'),
    fields: text('fields', { mode: 'json' }).$type<StoredField[]>().notNull(),
    values: text('values', { mode: 'json' }).$type<StoredValues>().notNull(),
    recordedByUserId: text('recorded_by_user_id'),
    archivedAt: text('archived_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at'),
  },
  (table) => [
    index('index_metaobject_entries_definition').on(table.definitionId),
    unique('metaobject_entries_definition_handle_unique').on(table.definitionId, table.handle),
  ],
)

export const metaobjectLinks = sqliteTable(
  'metaobject_links',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    entryId: text('entry_id').notNull().references(() => metaobjectEntries.id),
    targetType: text('target_type', { enum: METAOBJECT_LINK_TARGETS }).notNull(),
    targetId: text('target_id').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    unique('metaobject_links_entry_target_unique').on(table.entryId, table.targetType, table.targetId),
    index('index_metaobject_links_target').on(table.targetType, table.targetId),
  ],
)

export const automationRuns = sqliteTable(
  'automation_runs',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    definitionId: text('definition_id').notNull().references(() => metaobjectDefinitions.id),
    entryId: text('entry_id').notNull().references(() => metaobjectEntries.id),
    automationId: text('automation_id').notNull(),
    label: text('label').notNull(),
    dueOn: text('due_on'),
    error: text('error'),
    ranAt: text('ran_at').notNull(),
  },
  (table) => [
    unique('automation_runs_due_unique').on(table.entryId, table.automationId, table.dueOn),
    index('index_automation_runs_definition').on(table.definitionId, table.ranAt),
  ],
)

export const automationFailures = sqliteTable(
  'automation_failures',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    definitionId: text('definition_id').notNull().references(() => metaobjectDefinitions.id),
    automationId: text('automation_id').notNull(),
    label: text('label').notNull(),
    memberName: text('member_name').notNull(),
    error: text('error').notNull(),
    ranAt: text('ran_at').notNull(),
  },
  (table) => [index('index_automation_failures_definition').on(table.definitionId, table.ranAt)],
)

export type AutomationRunRow = typeof automationRuns.$inferSelect
export type MetaobjectDefinitionRow = typeof metaobjectDefinitions.$inferSelect
export type MetaobjectEntryRow = typeof metaobjectEntries.$inferSelect
