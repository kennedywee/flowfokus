import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { metaobjectDefinitions } from '../../db/schema.ts'

export const loadTypes = Effect.fn('Objects.loadTypes')(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ type: metaobjectDefinitions.type })
      .from(metaobjectDefinitions)
      .where(eq(metaobjectDefinitions.organizationId, organizationId)),
  )
  return new Set(rows.map(({ type }) => type))
})
