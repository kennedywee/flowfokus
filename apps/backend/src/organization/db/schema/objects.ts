import type { Schemas } from '@flowfokus/api'
import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import { FORM_ASKED, OBJECT_LINK_TARGETS } from './types.ts'

export type StoredField = Schemas['FormField']
export type StoredValues = Schemas['FormValues']

export const objectDefinitions = sqliteTable('object_definitions', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  name: text('name').notNull(),
  body: text('body'),
  asked: text('asked', { enum: FORM_ASKED }).notNull().default('never'),
  onNewMember: integer('on_new_member', { mode: 'boolean' }).notNull().default(false),
  programIds: text('program_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
  fields: text('fields', { mode: 'json' }).$type<StoredField[]>().notNull(),
  archivedAt: text('archived_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const objectRecords = sqliteTable(
  'object_records',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    definitionId: text('definition_id').notNull().references(() => objectDefinitions.id),
    name: text('name').notNull(),
    body: text('body'),
    fields: text('fields', { mode: 'json' }).$type<StoredField[]>().notNull(),
    values: text('values', { mode: 'json' }).$type<StoredValues>().notNull(),
    recordedByUserId: text('recorded_by_user_id'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('index_object_records_definition').on(table.definitionId)],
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

export type ObjectDefinitionRow = typeof objectDefinitions.$inferSelect
export type ObjectRecordRow = typeof objectRecords.$inferSelect
