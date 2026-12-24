import type { Schemas } from '@flowfokus/api'
import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { APP_PURPOSES, APP_SOURCES, APP_VERSION_STATUSES } from './types.ts'

export type StoredManifest = Schemas['AppManifest']

export const apps = sqliteTable(
  'apps',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    slug: text('slug').notNull(),
    // WHY: One app of a business keeps its shape. It is the shell itself, so it has no place among the apps.
    purpose: text('purpose', { enum: APP_PURPOSES }).notNull().default('app'),
    revision: integer('revision').notNull().default(1),
    archivedAt: text('archived_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('apps_org_slug_unique').on(table.organizationId, table.slug),
    uniqueIndex('index_apps_business').on(table.organizationId).where(sql`${table.purpose} = 'business'`),
  ],
)

export const appVersions = sqliteTable(
  'app_versions',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    appId: text('app_id').notNull().references(() => apps.id),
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
    unique('app_versions_app_number_unique').on(table.appId, table.number),
    uniqueIndex('index_app_versions_draft').on(table.appId).where(sql`${table.status} = 'draft'`),
    uniqueIndex('index_app_versions_live').on(table.appId).where(sql`${table.status} = 'live'`),
    index('index_app_versions_org').on(table.organizationId, table.status),
  ],
)

export type AppRow = typeof apps.$inferSelect
export type AppVersionRow = typeof appVersions.$inferSelect
