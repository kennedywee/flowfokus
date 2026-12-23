import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { objectDefinitions } from '../../db/schema.ts'

export const loadTypes = Effect.fn('Objects.loadTypes')(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ type: objectDefinitions.type })
      .from(objectDefinitions)
      .where(eq(objectDefinitions.organizationId, organizationId)),
  )
  return new Set(rows.map(({ type }) => type))
})
