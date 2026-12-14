import { and, eq, isNull } from 'drizzle-orm'
import { DateTime, Effect, Option, Predicate, Schema } from 'effect'
import { Hono } from 'hono'
import { Database } from '../db/client.ts'
import { organizationMemberships, organizations, users, workosEvents } from '../db/schema.ts'
import type { AppContext } from '../env.ts'
import { apiError } from '../http/errors.ts'
import { parseJsonRecordString } from '../http/idempotency.ts'
import { effectHandler } from '../http/runtime.ts'
import { Workos } from '../integrations/workos.ts'

const MAX_BODY_BYTES = 1_048_576
const ID_RE = /^[A-Za-z0-9_-]{1,255}$/
const EVENT_RE = /^[a-z_]+(\.[a-z_]+)+$/
const IGNORED_OUTCOMES = new Set(['organization_not_linked', 'unsupported_event', 'version_conflict'])

class WebhookApplyError extends Schema.TaggedError<WebhookApplyError>()('WebhookApplyError', {
  message: Schema.String,
}) {}

function nonEmptyString(value: unknown): string | null {
  return Predicate.isString(value) && value.trim() ? value : null
}

const finishEvent = Effect.fn('Webhooks.finishEvent')(function* (
  eventId: string,
  outcome: string,
  nowIso: string,
) {
  const database = yield* Database
  const status = IGNORED_OUTCOMES.has(outcome) ? ('ignored' as const) : ('processed' as const)
  yield* database.query((db) =>
    db
      .update(workosEvents)
      .set({
        status,
        outcome,
        attempts: 1,
        lastError: null,
        processedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(workosEvents.id, eventId)),
  )
  return status
})

const applyWorkosEvent = Effect.fn('Webhooks.applyWorkosEvent')(function* (
  eventId: string,
  eventType: string,
  data: Record<string, unknown>,
  occurredAt: string,
  nowIso: string,
) {
  const database = yield* Database
  const [subject, action] = eventType.split('.', 2)
  const deleted = action === 'deleted'

  if (action !== 'created' && action !== 'updated' && action !== 'deleted') {
    return yield* finishEvent(eventId, 'unsupported_event', nowIso)
  }

  let outcome = 'unsupported_event'

  if (subject === 'user') {
    const workosId = nonEmptyString(data.id)
    if (!workosId) return yield* new WebhookApplyError({ message: 'Missing user id' })
    const existing = yield* database.query((db) =>
      db.select().from(users).where(eq(users.workosId, workosId)).limit(1),
    )
    if (deleted) {
      const current = existing[0]
      if (current) {
        yield* database.query((db) =>
          db
            .update(users)
            .set({ workosDeletedAt: occurredAt, workosUpdatedAt: occurredAt, updatedAt: nowIso })
            .where(eq(users.id, current.id)),
        )
      }
      outcome = 'deleted'
    } else if (existing[0]) {
      const current = existing[0]
      yield* database.query((db) =>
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
      yield* database.query((db) =>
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
    const existing = yield* database.query((db) =>
      db.select().from(organizations).where(eq(organizations.workosId, workosId)).limit(1),
    )
    const current = existing[0]
    if (!current) {
      outcome = 'organization_not_linked'
    } else if (deleted) {
      yield* database.query((db) =>
        db
          .update(organizations)
          .set({ workosDeletedAt: occurredAt, workosUpdatedAt: occurredAt, updatedAt: nowIso })
          .where(eq(organizations.id, current.id)),
      )
      outcome = 'deleted'
    } else {
      yield* database.query((db) =>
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

    const orgRows = yield* database.query((db) =>
      db.select().from(organizations).where(eq(organizations.workosId, orgWorkosId)).limit(1),
    )
    const org = orgRows[0]
    if (!org) {
      outcome = 'organization_not_linked'
    } else {
      let userRows = yield* database.query((db) =>
        db.select().from(users).where(eq(users.workosId, userWorkosId)).limit(1),
      )
      if (!userRows[0] && !deleted) {
        const workos = yield* Workos
        const remoteUser = yield* workos.getUser(userWorkosId)
        yield* database.query((db) =>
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
        userRows = yield* database.query((db) =>
          db.select().from(users).where(eq(users.workosId, userWorkosId)).limit(1),
        )
      }

      const user = userRows[0]
      if (!user) {
        outcome = 'user_deleted'
      } else {
        const existingByWorkos = yield* database.query((db) =>
          db
            .select()
            .from(organizationMemberships)
            .where(eq(organizationMemberships.workosId, workosId))
            .limit(1),
        )
        const existingLive =
          existingByWorkos[0] ??
          (yield* database.query((db) =>
            db
              .select()
              .from(organizationMemberships)
              .where(
                and(
                  eq(organizationMemberships.organizationId, org.id),
                  eq(organizationMemberships.userId, user.id),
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

        if (deleted) {
          if (existingLive) {
            yield* database.query((db) =>
              db
                .update(organizationMemberships)
                .set({ workosDeletedAt: occurredAt, workosUpdatedAt: occurredAt, updatedAt: nowIso })
                .where(eq(organizationMemberships.id, existingLive.id)),
            )
          }
          outcome = 'deleted'
        } else if (existingLive) {
          yield* database.query((db) =>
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
          yield* database.query((db) =>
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

export const webhookRoutes = new Hono<AppContext>()

webhookRoutes.post(
  '/workos',
  effectHandler((c) =>
    Effect.gen(function* () {
      const workos = yield* Workos
      const database = yield* Database
      const secret = yield* workos.requireWebhookSecret

      const contentLength = Number.parseInt(c.req.header('Content-Length') ?? '0', 10)
      if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
        return yield* apiError(413, 'bad_request', `The webhook body is larger than ${MAX_BODY_BYTES} bytes.`)
      }
      const body = yield* Effect.promise(() => c.req.text())
      if (new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES) {
        return yield* apiError(413, 'bad_request', `The webhook body is larger than ${MAX_BODY_BYTES} bytes.`)
      }

      yield* workos.verifyWebhookSignature(body, c.req.header('WorkOS-Signature'), secret)

      const raw = yield* Effect.try({
        try: () => JSON.parse(body) as unknown,
        catch: () => apiError(400, 'bad_request', 'The body is not valid JSON.'),
      })
      const doc = Predicate.isObject(raw) ? (raw as Record<string, unknown>) : Option.getOrNull(parseJsonRecordString(body))
      if (!doc || Array.isArray(raw)) {
        return yield* apiError(400, 'bad_request', 'The body is not a JSON object.')
      }

      const workosId = nonEmptyString(doc.id)
      const eventType = nonEmptyString(doc.event)
      const data = Predicate.isObject(doc.data) && !Array.isArray(doc.data) ? (doc.data as Record<string, unknown>) : null
      const createdAtRaw = nonEmptyString(doc.created_at)
      const parsedTime = createdAtRaw ? DateTime.make(createdAtRaw) : Option.none()
      if (
        !workosId ||
        !ID_RE.test(workosId) ||
        !eventType ||
        !EVENT_RE.test(eventType) ||
        !data ||
        Option.isNone(parsedTime)
      ) {
        return yield* apiError(400, 'bad_request', 'The body is not a WorkOS event.')
      }

      const occurredAt = DateTime.formatIso(parsedTime.value)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const subjectId = nonEmptyString(data.id)
      const organizationWorkosId = eventType.startsWith('organization.')
        ? subjectId
        : nonEmptyString(data.organization_id)

      const existing = yield* database.query((db) =>
        db.select().from(workosEvents).where(eq(workosEvents.workosId, workosId)).limit(1),
      )
      if (existing[0]) {
        return c.json({
          data: {
            id: existing[0].workosId,
            event: existing[0].eventType,
            status: existing[0].status,
            duplicate: true,
          },
        })
      }

      const id = crypto.randomUUID()
      yield* database.query((db) =>
        db.insert(workosEvents).values({
          id,
          workosId,
          eventType,
          subjectId,
          organizationWorkosId,
          occurredAt,
          payload: doc,
          status: 'pending',
          attempts: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      )

      const status = yield* applyWorkosEvent(id, eventType, data, occurredAt, nowIso).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            const message = error.message.slice(0, 2000)
            yield* database.query((db) =>
              db
                .update(workosEvents)
                .set({ status: 'failed', attempts: 1, lastError: message, processedAt: null, updatedAt: nowIso })
                .where(eq(workosEvents.id, id)),
            )
            return 'failed'
          }),
        ),
      )

      return c.json({
        data: {
          id: workosId,
          event: eventType,
          status,
          duplicate: false,
        },
      })
    }),
  ),
)
