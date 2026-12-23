import type { Schemas } from '@flowfokus/api'
import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import { apps } from './apps.ts'
import { FORM_ASKED, OBJECT_LINK_TARGETS, OBJECT_PURPOSES } from './types.ts'

export type StoredField = Schemas['FormField']
export type StoredValues = Schemas['FormValues']
export type StoredRule = Schemas['AppRule']
export type StoredAction = Schemas['AppAction']
export type StoredAutomation = Schemas['AppAutomation']

export const objectDefinitions = sqliteTable(
  'object_definitions',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    appId: text('app_id').references(() => apps.id),
    purpose: text('purpose', { enum: OBJECT_PURPOSES }).notNull().default('form'),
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
  (table) => [unique('object_definitions_org_type_unique').on(table.organizationId, table.type)],
)

export const objectRecords = sqliteTable(
  'object_records',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    definitionId: text('definition_id').notNull().references(() => objectDefinitions.id),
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
    index('index_object_records_definition').on(table.definitionId),
    unique('object_records_definition_handle_unique').on(table.definitionId, table.handle),
  ],
)

export const objectLinks = sqliteTable(
  'object_links',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    recordId: text('record_id').notNull().references(() => objectRecords.id),
    targetType: text('target_type', { enum: OBJECT_LINK_TARGETS }).notNull(),
    targetId: text('target_id').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    unique('object_links_record_target_unique').on(table.recordId, table.targetType, table.targetId),
    index('index_object_links_target').on(table.targetType, table.targetId),
  ],
)

export const automationRuns = sqliteTable(
  'automation_runs',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    definitionId: text('definition_id').notNull().references(() => objectDefinitions.id),
    recordId: text('record_id').notNull().references(() => objectRecords.id),
    automationId: text('automation_id').notNull(),
    label: text('label').notNull(),
    dueOn: text('due_on'),
    error: text('error'),
    ranAt: text('ran_at').notNull(),
  },
  (table) => [
    unique('automation_runs_due_unique').on(table.recordId, table.automationId, table.dueOn),
    index('index_automation_runs_definition').on(table.definitionId, table.ranAt),
  ],
)

export const automationFailures = sqliteTable(
  'automation_failures',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    definitionId: text('definition_id').notNull().references(() => objectDefinitions.id),
    automationId: text('automation_id').notNull(),
    label: text('label').notNull(),
    memberName: text('member_name').notNull(),
    error: text('error').notNull(),
    ranAt: text('ran_at').notNull(),
  },
  (table) => [index('index_automation_failures_definition').on(table.definitionId, table.ranAt)],
)

export type AutomationRunRow = typeof automationRuns.$inferSelect
export type ObjectDefinitionRow = typeof objectDefinitions.$inferSelect
export type ObjectRecordRow = typeof objectRecords.$inferSelect
