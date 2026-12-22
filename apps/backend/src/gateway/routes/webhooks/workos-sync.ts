import { and, eq, isNull } from 'drizzle-orm'
import { Effect, Predicate, Schema } from 'effect'
import { Directory } from '../../../directory/client.ts'
import { organizationMemberships, organizations, users, workosEvents } from '../../../directory/schema.ts'
import { Workos } from '../../../integrations/workos.ts'
import { isStaleVersion, nonEmptyString, wasDeleted } from './ordering.ts'

const IGNORED_OUTCOMES = new Set(['organization_not_linked', 'unsupported_event', 'version_conflict'])

class WebhookApplyError extends Schema.TaggedError<WebhookApplyError>()('WebhookApplyError', {
  message: Schema.String,
}) {}

const finishEvent = Effect.fn('Webhooks.finishEvent')(function* (
  eventId: string,
  outcome: string,
  nowIso: string,
) {
  const directory = yield* Directory
  const status = IGNORED_OUTCOMES.has(outcome) ? ('ignored' as const) : ('processed' as const)
  yield* directory.query((db) =>
    db
      .update(workosEvents)
      .set({
        status,
        outcome,
        lastError: null,
        processedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(workosEvents.id, eventId)),
  )
  return status
})

export const applyWorkosEvent = Effect.fn('Webhooks.applyWorkosEvent')(function* (
  eventId: string,
  eventType: string,
  data: Record<string, unknown>,
  occurredAt: string,
  nowIso: string,
) {
  const directory = yield* Directory
  const [subject, action] = eventType.split('.', 2)
  const deleted = action === 'deleted'

  if (action !== 'created' && action !== 'updated' && action !== 'deleted') {
    return yield* finishEvent(eventId, 'unsupported_event', nowIso)
  }

  const subjectId = nonEmptyString(data.id)
  if (!deleted && subject && subjectId && (yield* wasDeleted(subject, subjectId))) {
    return yield* finishEvent(eventId, 'version_conflict', nowIso)
  }

  let outcome = 'unsupported_event'

  if (subject === 'user') {
    const workosId = nonEmptyString(data.id)
    if (!workosId) return yield* new WebhookApplyError({ message: 'Missing user id' })
    const existing = yield* directory.query((db) =>
      db.select().from(users).where(eq(users.workosId, workosId)).limit(1),
    )
    if (deleted) {
      const current = existing[0]
      if (current) {
        yield* directory.query((db) =>
          db
            .update(users)
            .set({ workosDeletedAt: occurredAt, workosUpdatedAt: occurredAt, updatedAt: nowIso })
            .where(eq(users.id, current.id)),
        )
      }
      outcome = 'deleted'
    } else if (existing[0] && isStaleVersion(existing[0].workosUpdatedAt, occurredAt)) {
      outcome = 'version_conflict'
    } else if (existing[0]) {
      const current = existing[0]
      yield* directory.query((db) =>
        db
          .update(users)
          .set({
            email: nonEmptyString(data.email) ?? current.email,
            firstName: Predicate.isString(data.first_name) ? data.first_name : current.firstName,
            lastName: Predicate.isString(data.last_name) ? data.last_name : current.lastName,
            workosUpdatedAt: occurredAt,
            updatedAt: nowIso,
          })
          .where(eq(users.id, current.id)),
      )
      outcome = 'updated'
    } else {
      yield* directory.query((db) =>
        db.insert(users).values({
          id: crypto.randomUUID(),
          workosId,
          email: nonEmptyString(data.email) ?? `${workosId}@unknown.invalid`,
          firstName: Predicate.isString(data.first_name) ? data.first_name : null,
          lastName: Predicate.isString(data.last_name) ? data.last_name : null,
          workosUpdatedAt: occurredAt,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      )
      outcome = 'created'
    }
  } else if (subject === 'organization') {
    const workosId = nonEmptyString(data.id)
    if (!workosId) return yield* new WebhookApplyError({ message: 'Missing organization id' })
    const existing = yield* directory.query((db) =>
      db.select().from(organizations).where(eq(organizations.workosId, workosId)).limit(1),
    )
    const current = existing[0]
    if (!current) {
      outcome = 'organization_not_linked'
    } else if (deleted) {
      yield* directory.query((db) =>
        db
          .update(organizations)
          .set({ workosDeletedAt: occurredAt, workosUpdatedAt: occurredAt, updatedAt: nowIso })
          .where(eq(organizations.id, current.id)),
      )
      outcome = 'deleted'
    } else if (isStaleVersion(current.workosUpdatedAt, occurredAt)) {
      outcome = 'version_conflict'
    } else {
      yield* directory.query((db) =>
        db
          .update(organizations)
          .set({
            name: nonEmptyString(data.name) ?? current.name,
            workosUpdatedAt: occurredAt,
            updatedAt: nowIso,
          })
          .where(eq(organizations.id, current.id)),
      )
      outcome = 'updated'
    }
  } else if (subject === 'organization_membership') {
    const workosId = nonEmptyString(data.id)
    const orgWorkosId = nonEmptyString(data.organization_id)
    const userWorkosId = nonEmptyString(data.user_id)
    if (!workosId || !orgWorkosId || !userWorkosId) {
      return yield* new WebhookApplyError({ message: 'Missing organization membership fields' })
    }

    const orgRows = yield* directory.query((db) =>
      db.select().from(organizations).where(eq(organizations.workosId, orgWorkosId)).limit(1),
    )
    const org = orgRows[0]
    if (!org) {
      outcome = 'organization_not_linked'
    } else {
      let userRows = yield* directory.query((db) =>
        db.select().from(users).where(eq(users.workosId, userWorkosId)).limit(1),
      )
      if (!userRows[0] && !deleted) {
        const workos = yield* Workos
        const remoteUser = yield* workos.getUser(userWorkosId).pipe(
          Effect.catchIf(
            (error) => error.status === 404,
            () => Effect.succeed(null),
          ),
        )
        if (remoteUser) yield* directory.query((db) =>
          db
            .insert(users)
            .values({
              id: crypto.randomUUID(),
              workosId: remoteUser.id,
              email: remoteUser.email,
              firstName: remoteUser.first_name ?? null,
              lastName: remoteUser.last_name ?? null,
              workosUpdatedAt: remoteUser.updated_at ?? nowIso,
              createdAt: nowIso,
              updatedAt: nowIso,
            })
            .onConflictDoNothing(),
        )
        userRows = yield* directory.query((db) =>
          db.select().from(users).where(eq(users.workosId, userWorkosId)).limit(1),
        )
      }

      const user = userRows[0]
      if (!user) {
        outcome = 'user_deleted'
      } else {
        const existingByWorkos = yield* directory.query((db) =>
          db
            .select()
            .from(organizationMemberships)
            .where(eq(organizationMemberships.workosId, workosId))
            .limit(1),
        )
        const existingLive =
          existingByWorkos[0] ??
          (yield* directory.query((db) =>
            db
              .select()
              .from(organizationMemberships)
              .where(
                and(
                  eq(organizationMemberships.organizationId, org.id),
                  eq(organizationMemberships.userId, user.id),
                  isNull(organizationMemberships.workosId),
                  isNull(organizationMemberships.workosDeletedAt),
                ),
              )
              .limit(1),
          ))[0]

        const roleObj = Predicate.isObject(data.role) ? (data.role as Record<string, unknown>) : null
        const roleSlug =
          nonEmptyString(roleObj?.slug) ?? nonEmptyString(data.role_slug) ?? existingLive?.role ?? 'receptionist'
        const statusRaw = nonEmptyString(data.status)
        const status =
          statusRaw === 'active' || statusRaw === 'inactive' || statusRaw === 'pending' ? statusRaw : 'active'

        if (!deleted && existingByWorkos[0]?.workosDeletedAt) {
          outcome = 'version_conflict'
        } else if (deleted) {
          if (existingLive) {
            yield* directory.query((db) =>
              db
                .update(organizationMemberships)
                .set({ workosDeletedAt: occurredAt, workosUpdatedAt: occurredAt, updatedAt: nowIso })
                .where(eq(organizationMemberships.id, existingLive.id)),
            )
          }
          outcome = 'deleted'
        } else if (existingLive && isStaleVersion(existingLive.workosUpdatedAt, occurredAt)) {
          outcome = 'version_conflict'
        } else if (existingLive) {
          yield* directory.query((db) =>
            db
              .update(organizationMemberships)
              .set({
                workosId,
                role: roleSlug,
                status,
                workosUpdatedAt: occurredAt,
                syncedAt: nowIso,
                updatedAt: nowIso,
              })
              .where(eq(organizationMemberships.id, existingLive.id)),
          )
          outcome = 'updated'
        } else {
          yield* directory.query((db) =>
            db.insert(organizationMemberships).values({
              id: crypto.randomUUID(),
              organizationId: org.id,
              userId: user.id,
              workosId,
              role: roleSlug,
              status,
              workosUpdatedAt: occurredAt,
              syncedAt: nowIso,
              createdAt: nowIso,
              updatedAt: nowIso,
            }),
          )
          outcome = 'created'
        }
      }
    }
  }

  return yield* finishEvent(eventId, outcome, nowIso)
})
