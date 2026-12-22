import { and, eq, inArray, isNull, lt } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Directory } from '../../directory/client.ts'
import { type OrganizationRow, organizationMemberships, organizations, users } from '../../directory/schema.ts'
import { apiError } from '../../http/errors.ts'
import { Workos, type WorkosUserRecord } from '../../integrations/workos.ts'

const IDS_PER_QUERY = 90

const orNullWhenMissing = <A, E extends { message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.catchIf(
      (error) => 'status' in error && error.status === 404,
      () => Effect.succeed(null),
    ),
  )

const latest = (stored: string | null, remote: string | null) =>
  stored && (!remote || Date.parse(stored) >= Date.parse(remote)) ? stored : remote

const loadRemote = Effect.fnUntraced(function* (workosId: string, localUserIds: readonly string[]) {
  const workos = yield* Workos
  const [memberships, listed] = yield* Effect.all(
    [workos.listOrganizationMemberships(workosId), workos.listOrganizationUsers(workosId)],
    { concurrency: 2 },
  )
  const found = new Map<string, WorkosUserRecord>(listed.map((user) => [user.id, user]))
  const wanted = [...new Set([...memberships.map(({ user_id }) => user_id), ...localUserIds])]
  const fetched = yield* Effect.forEach(
    wanted.filter((id) => !found.has(id)),
    (id) => orNullWhenMissing(workos.getUser(id)).pipe(Effect.map((user) => ({ id, user }))),
    { concurrency: 5 },
  )
  for (const { id, user } of fetched) if (user) found.set(id, user)
  return {
    memberships,
    people: wanted.flatMap((id) => found.get(id) ?? []),
    deletedUserIds: fetched.filter(({ user }) => !user).map(({ id }) => id),
  }
})

const loadUsers = Effect.fnUntraced(function* (workosIds: readonly string[]) {
  const directory = yield* Directory
  const pages = Array.from({ length: Math.ceil(workosIds.length / IDS_PER_QUERY) }, (_, page) =>
    workosIds.slice(page * IDS_PER_QUERY, (page + 1) * IDS_PER_QUERY),
  )
  const rows = yield* Effect.forEach(pages, (ids) =>
    directory.query((db) => db.select().from(users).where(inArray(users.workosId, ids))),
  )
  return new Map(rows.flat().map((user) => [user.workosId, user]))
})

// WHY: Everything is read from WorkOS before the one batch that writes, so a failed read changes nothing. Rows changed since the read began are newer and stay as they are.
export const reconcileOrganization = Effect.fn('WorkosSync.reconcileOrganization')(function* (
  organization: OrganizationRow,
) {
  const directory = yield* Directory
  const workos = yield* Workos
  const { workosId } = organization
  if (!workosId) return yield* apiError(422, 'staff_change_refused', 'This organization is not linked to WorkOS.')

  const at = DateTime.formatIso(yield* DateTime.now)
  const remoteOrganization = yield* orNullWhenMissing(workos.getOrganization(workosId))
  if (!remoteOrganization) {
    yield* directory.query((db) =>
      db
        .update(organizations)
        .set({ workosDeletedAt: at, workosUpdatedAt: at, updatedAt: at })
        .where(and(eq(organizations.id, organization.id), isNull(organizations.workosDeletedAt))),
    )
    return 1
  }

  const local = yield* directory.query((db) =>
    db
      .select({ membership: organizationMemberships, user: users })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(eq(organizationMemberships.organizationId, organization.id)),
  )
  const live = local.filter(({ membership }) => membership.workosDeletedAt === null)
  const remote = yield* loadRemote(
    workosId,
    live.filter(({ user }) => user.workosDeletedAt === null).map(({ user }) => user.workosId),
  )
  const knownUsers = yield* loadUsers([...remote.people.map(({ id }) => id), ...remote.deletedUserIds])

  const changedPeople = remote.people.flatMap((person) => {
    const user = knownUsers.get(person.id)
    if (!user || user.workosDeletedAt) return []
    const values = { email: person.email || user.email, firstName: person.first_name, lastName: person.last_name }
    const same =
      values.email === user.email && values.firstName === user.firstName && values.lastName === user.lastName
    return same ? [] : [{ id: user.id, ...values, workosUpdatedAt: latest(user.workosUpdatedAt, person.updated_at ?? null) }]
  })
  const newPeople = remote.people
    .filter(({ id }) => !knownUsers.has(id))
    .map((person) => ({
      id: crypto.randomUUID(),
      workosId: person.id,
      email: person.email || `${person.id}@unknown.invalid`,
      firstName: person.first_name,
      lastName: person.last_name,
      workosUpdatedAt: person.updated_at,
      createdAt: at,
      updatedAt: at,
    }))
  const deletedUsers = remote.deletedUserIds.flatMap((id) => {
    const user = knownUsers.get(id)
    return user && !user.workosDeletedAt ? [user.id] : []
  })
  const userIds = new Map([
    ...[...knownUsers.values()].filter((user) => !user.workosDeletedAt).map((user) => [user.workosId, user.id] as const),
    ...newPeople.map((user) => [user.workosId, user.id] as const),
  ])

  const tombstoned = new Set(
    local.filter(({ membership }) => membership.workosDeletedAt).map(({ membership }) => membership.workosId),
  )
  const matched = remote.memberships.flatMap((item) => {
    const userId = userIds.get(item.user_id)
    if (!userId || tombstoned.has(item.id)) return []
    const current = live.find(
      ({ membership }) =>
        membership.workosId === item.id || (membership.workosId === null && membership.userId === userId),
    )?.membership
    const status: 'active' | 'inactive' | 'pending' =
      item.status === 'inactive' || item.status === 'pending' ? item.status : 'active'
    const values = { workosId: item.id, role: item.role_slug ?? current?.role ?? 'receptionist', status }
    return [{ userId, current, values, updatedAt: latest(current?.workosUpdatedAt ?? null, item.updated_at) }]
  })
  const kept = new Set(matched.map(({ current }) => current?.id))
  const removed = live.filter(({ membership }) => !kept.has(membership.id)).map(({ membership }) => membership.id)
  const changedMemberships = matched.filter(
    ({ current, values }) =>
      !current ||
      current.workosId !== values.workosId ||
      current.role !== values.role ||
      current.status !== values.status,
  )

  const renamed = remoteOrganization.name !== '' && remoteOrganization.name !== organization.name
  yield* directory.batch((db) => [
    ...(renamed
      ? [
          db
            .update(organizations)
            .set({
              name: remoteOrganization.name,
              workosUpdatedAt: latest(organization.workosUpdatedAt, remoteOrganization.updated_at),
              updatedAt: at,
            })
            .where(and(eq(organizations.id, organization.id), lt(organizations.updatedAt, at))),
        ]
      : []),
    ...changedPeople.map(({ id, ...values }) =>
      db
        .update(users)
        .set({ ...values, updatedAt: at })
        .where(and(eq(users.id, id), lt(users.updatedAt, at))),
    ),
    ...deletedUsers.map((id) =>
      db
        .update(users)
        .set({ workosDeletedAt: at, workosUpdatedAt: at, updatedAt: at })
        .where(and(eq(users.id, id), lt(users.updatedAt, at))),
    ),
    ...newPeople.map((values) => db.insert(users).values(values)),
    ...removed.map((id) =>
      db
        .update(organizationMemberships)
        .set({ workosDeletedAt: at, workosUpdatedAt: at, updatedAt: at })
        .where(and(eq(organizationMemberships.id, id), lt(organizationMemberships.updatedAt, at))),
    ),
    ...changedMemberships.map(({ userId, current, values, updatedAt }) =>
      current
        ? db
            .update(organizationMemberships)
            .set({ ...values, workosUpdatedAt: updatedAt, syncedAt: at, updatedAt: at })
            .where(and(eq(organizationMemberships.id, current.id), lt(organizationMemberships.updatedAt, at)))
        : db.insert(organizationMemberships).values({
            id: crypto.randomUUID(),
            organizationId: organization.id,
            userId,
            ...values,
            workosUpdatedAt: updatedAt,
            syncedAt: at,
            createdAt: at,
            updatedAt: at,
          }),
    ),
    db.update(organizations).set({ workosSyncedAt: at }).where(eq(organizations.id, organization.id)),
  ])
  return (
    Number(renamed) +
    changedPeople.length +
    newPeople.length +
    deletedUsers.length +
    removed.length +
    changedMemberships.length
  )
})
