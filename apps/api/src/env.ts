import type { AppDb } from './db/client.ts'
import type { organizations } from './db/schema.ts'

export type OrganizationRow = typeof organizations.$inferSelect

interface EnvBindings {
  DB: D1Database
  PAYMENTS_ENABLED?: string
  WORKER_SECRET?: string
}

interface AppVariables {
  db: AppDb
  now: Date
  organization?: OrganizationRow
}

export interface AppContext {
  Bindings: EnvBindings
  Variables: AppVariables
}
