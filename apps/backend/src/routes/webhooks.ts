import { eq } from 'drizzle-orm'
import { DateTime, Effect, Option, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../db/client.ts'
import { workosEvents } from '../db/schema.ts'
import type { AppContext } from '../env.ts'
import { apiError } from '../http/errors.ts'
import { parseJsonRecordString } from '../http/idempotency.ts'
import { effectHandler } from '../http/runtime.ts'
import { Workos } from '../integrations/workos.ts'
import { applyWorkosEvent, nonEmptyString } from './webhooks/workos-sync.ts'

const MAX_BODY_BYTES = 1_048_576
const ID_RE = /^[A-Za-z0-9_-]{1,255}$/
const EVENT_RE = /^[a-z_]+(\.[a-z_]+)+$/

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
