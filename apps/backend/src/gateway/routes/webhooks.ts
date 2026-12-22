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
import { claimWorkosEvent, processWorkosEvent, STALE_PENDING_MS } from './webhooks/process-event.ts'

const MAX_BODY_BYTES = 1_048_576
const ID_RE = /^[A-Za-z0-9_-]{1,255}$/
const EVENT_RE = /^[a-z_]+(\.[a-z_]+)+$/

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

      const [inserted] = yield* directory.query((db) =>
        db
          .insert(workosEvents)
          .values({
            id: crypto.randomUUID(),
            workosId,
            eventType,
            subjectId,
            organizationWorkosId,
            occurredAt,
            payload: doc,
            status: 'pending',
            attempts: 1,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .onConflictDoNothing({ target: workosEvents.workosId })
          .returning({ id: workosEvents.id }),
      )
      const [previous] = inserted
        ? []
        : yield* directory.query((db) =>
            db.select().from(workosEvents).where(eq(workosEvents.workosId, workosId)).limit(1),
          )
      if (previous) {
        const retryable =
          previous.status === 'failed' ||
          (previous.status === 'pending' && Date.parse(nowIso) - Date.parse(previous.updatedAt) > STALE_PENDING_MS)
        if (!retryable || !(yield* claimWorkosEvent(previous, nowIso))) {
          return c.json({
            data: { id: previous.workosId, event: previous.eventType, status: previous.status, duplicate: true },
          })
        }
      }
      const id = inserted?.id ?? previous?.id
      if (!id) return yield* apiError(500, 'internal_error', 'The event could not be stored. WorkOS retries the delivery.')

      const status = yield* processWorkosEvent({ id, eventType, payload: doc, occurredAt }, nowIso)
      if (status === 'failed') {
        return yield* apiError(500, 'internal_error', 'The event could not be processed. WorkOS retries the delivery.')
      }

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
