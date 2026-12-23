import type { Schemas } from '@flowfokus/api'
import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { APP_SOURCES, APP_VERSION_STATUSES } from './types.ts'

export type StoredManifest = Schemas['AppManifest']

export const gymApps = sqliteTable(
  'gym_apps',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    slug: text('slug').notNull(),
    revision: integer('revision').notNull().default(1),
    archivedAt: text('archived_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [unique('gym_apps_org_slug_unique').on(table.organizationId, table.slug)],
)

export const gymAppVersions = sqliteTable(
  'gym_app_versions',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    appId: text('app_id').notNull().references(() => gymApps.id),
    number: integer('number').notNull(),
    status: text('status', { enum: APP_VERSION_STATUSES }).notNull(),
    source: text('source', { enum: APP_SOURCES }).notNull(),
    manifest: text('manifest', { mode: 'json' }).$type<StoredManifest>().notNull(),
    restoredFrom: integer('restored_from'),
    createdByUserId: text('created_by_user_id').notNull(),
    appliedByUserId: text('applied_by_user_id'),
    appliedAt: text('applied_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('gym_app_versions_app_number_unique').on(table.appId, table.number),
    uniqueIndex('index_gym_app_versions_draft').on(table.appId).where(sql`${table.status} = 'draft'`),
    uniqueIndex('index_gym_app_versions_live').on(table.appId).where(sql`${table.status} = 'live'`),
    index('index_gym_app_versions_org').on(table.organizationId, table.status),
  ],
)

export type GymAppRow = typeof gymApps.$inferSelect
export type GymAppVersionRow = typeof gymAppVersions.$inferSelect
