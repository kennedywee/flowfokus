import { and, eq, inArray, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Directory } from './client.ts'
import { organizationMemberships, type UserRow, users } from './schema.ts'

export function formatActorName(user: Pick<UserRow, 'firstName' | 'lastName' | 'email'>): string {
  const parts = [user.firstName, user.lastName].filter((part): part is string => Boolean(part?.trim()))
  return parts.length > 0 ? parts.join(' ') : user.email
}

export const loadStaffNames = Effect.fn('Directory.loadStaffNames')(function* (organizationId: string) {
  const directory = yield* Directory
  const rows = yield* directory.query((db) =>
    db
      .select({
        id: organizationMemberships.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(eq(organizationMemberships.organizationId, organizationId)),
  )
  return new Map(rows.map((row) => [row.id, formatActorName(row)]))
})

export const loadActiveStaff = Effect.fn('Directory.loadActiveStaff')(function* (organizationId: string) {
  const directory = yield* Directory
  const rows = yield* directory.query((db) =>
    db
      .select({ membership: organizationMemberships, user: users })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.status, 'active'),
          isNull(organizationMemberships.workosDeletedAt),
        ),
      ),
  )
  return rows
    .map(({ membership, user }) => ({ id: membership.id, name: formatActorName(user) }))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id))
})

export const loadUserNames = Effect.fn('Directory.loadUserNames')(function* (userIds: readonly string[]) {
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return new Map<string, string>()
  const directory = yield* Directory
  const rows = yield* directory.query((db) => db.select().from(users).where(inArray(users.id, ids)))
  return new Map(rows.map((row) => [row.id, formatActorName(row)]))
})

export const loadUserEmail = Effect.fn('Directory.loadUserEmail')(function* (userId: string) {
  const directory = yield* Directory
  const [user] = yield* directory.query((db) =>
    db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1),
  )
  return user?.email ?? null
})
