import { eq } from 'drizzle-orm'
import { DateTime, Effect, Option, Predicate } from 'effect'
import { Hono } from 'hono'
import { Directory } from '../../directory/client.ts'
import { workosEvents } from '../../directory/schema.ts'
import { apiError } from '../../http/errors.ts'
import { parseJsonRecordString } from '../../http/idempotency.ts'
import { Workos } from '../../integrations/workos.ts'
import { effectHandler, type GatewayContext } from '../runtime.ts'
import { nonEmptyString } from './webhooks/ordering.ts'
import { applyWorkosEvent } from './webhooks/workos-sync.ts'

const MAX_BODY_BYTES = 1_048_576
const ID_RE = /^[A-Za-z0-9_-]{1,255}$/
const EVENT_RE = /^[a-z_]+(\.[a-z_]+)+$/
const STALE_PENDING_MS = 5 * 60 * 1000

export const webhookRoutes = new Hono<GatewayContext>()

webhookRoutes.post(
  '/workos',
  effectHandler((c) =>
    Effect.gen(function* () {
      const workos = yield* Workos
      const directory = yield* Directory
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

      const existing = yield* directory.query((db) =>
        db.select().from(workosEvents).where(eq(workosEvents.workosId, workosId)).limit(1),
      )
      const previous = existing[0]
      const retryable =
        previous &&
        (previous.status === 'failed' ||
          (previous.status === 'pending' && Date.parse(nowIso) - Date.parse(previous.updatedAt) > STALE_PENDING_MS))
      if (previous && !retryable) {
        return c.json({
          data: {
            id: previous.workosId,
            event: previous.eventType,
            status: previous.status,
            duplicate: true,
          },
        })
      }

      const id = previous?.id ?? crypto.randomUUID()
      const attempts = (previous?.attempts ?? 0) + 1
      yield* directory.query((db) =>
        previous
          ? db
              .update(workosEvents)
              .set({ status: 'pending', attempts, updatedAt: nowIso })
              .where(eq(workosEvents.id, previous.id))
          : db.insert(workosEvents).values({
          id,
          workosId,
          eventType,
          subjectId,
          organizationWorkosId,
          occurredAt,
          payload: doc,
          status: 'pending',
          attempts,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      )

      const status = yield* applyWorkosEvent(id, eventType, data, occurredAt, nowIso).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            const message = error.message.slice(0, 2000)
            yield* directory.query((db) =>
              db
                .update(workosEvents)
                .set({ status: 'failed', lastError: message, processedAt: null, updatedAt: nowIso })
                .where(eq(workosEvents.id, id)),
            )
            return yield* apiError(500, 'internal_error', 'The event could not be processed. WorkOS retries the delivery.')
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
