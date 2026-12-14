import { and, eq, isNull } from 'drizzle-orm'
import { Hono } from 'hono'
import type { AppDb } from '../db/client.ts'
import { organizationMemberships, organizations, users, workosEvents } from '../db/schema.ts'
import type { AppContext, EnvBindings } from '../env.ts'
import { ApiError } from '../http/errors.ts'
import { requireWebhookSecret, verifyWorkosWebhookSignature, WorkosApiClient } from '../integrations/workos.ts'

const MAX_BODY_BYTES = 1_048_576
const ID_RE = /^[A-Za-z0-9_-]{1,255}$/
const EVENT_RE = /^[a-z_]+(\.[a-z_]+)+$/
const IGNORED_OUTCOMES = new Set(['organization_not_linked', 'unsupported_event', 'version_conflict'])

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

async function applyWorkosEvent(
  db: AppDb,
  env: EnvBindings,
  eventId: string,
  eventType: string,
  data: Record<string, unknown>,
  occurredAt: string,
  nowIso: string,
): Promise<string> {
  const [subject, action] = eventType.split('.', 2)
  const deleted = action === 'deleted'

  if (action !== 'created' && action !== 'updated' && action !== 'deleted') {
    return finishEvent(db, eventId, 'unsupported_event', nowIso)
  }

  let outcome = 'unsupported_event'

  if (subject === 'user') {
    const workosId = asString(data.id)
    if (!workosId) throw new Error('Missing user id')
    const existing = await db.select().from(users).where(eq(users.workosId, workosId)).limit(1)
    if (deleted) {
      if (existing[0]) {
        await db
          .update(users)
          .set({ workosDeletedAt: occurredAt, workosUpdatedAt: occurredAt, updatedAt: nowIso })
          .where(eq(users.id, existing[0].id))
      }
      outcome = 'deleted'
    } else if (existing[0]) {
      await db
        .update(users)
        .set({
          email: asString(data.email) ?? existing[0].email,
          firstName: typeof data.first_name === 'string' ? data.first_name : existing[0].firstName,
          lastName: typeof data.last_name === 'string' ? data.last_name : existing[0].lastName,
          workosUpdatedAt: occurredAt,
          updatedAt: nowIso,
        })
        .where(eq(users.id, existing[0].id))
      outcome = 'updated'
    } else {
      await db.insert(users).values({
        id: crypto.randomUUID(),
        workosId,
        email: asString(data.email) ?? `${workosId}@unknown.invalid`,
        firstName: typeof data.first_name === 'string' ? data.first_name : null,
        lastName: typeof data.last_name === 'string' ? data.last_name : null,
        workosUpdatedAt: occurredAt,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      outcome = 'created'
    }
  } else if (subject === 'organization') {
    const workosId = asString(data.id)
    if (!workosId) throw new Error('Missing organization id')
    const existing = await db.select().from(organizations).where(eq(organizations.workosId, workosId)).limit(1)
    if (!existing[0]) {
      outcome = 'organization_not_linked'
    } else if (deleted) {
      await db
        .update(organizations)
        .set({ workosDeletedAt: occurredAt, workosUpdatedAt: occurredAt, updatedAt: nowIso })
        .where(eq(organizations.id, existing[0].id))
      outcome = 'deleted'
    } else {
      await db
        .update(organizations)
        .set({
          name: asString(data.name) ?? existing[0].name,
          workosUpdatedAt: occurredAt,
          updatedAt: nowIso,
        })
        .where(eq(organizations.id, existing[0].id))
      outcome = 'updated'
    }
  } else if (subject === 'organization_membership') {
    const workosId = asString(data.id)
    const orgWorkosId = asString(data.organization_id)
    const userWorkosId = asString(data.user_id)
    if (!workosId || !orgWorkosId || !userWorkosId) throw new Error('Missing organization membership fields')

    const orgRows = await db.select().from(organizations).where(eq(organizations.workosId, orgWorkosId)).limit(1)
    const org = orgRows[0]
    if (!org) {
      outcome = 'organization_not_linked'
    } else {
      let userRows = await db.select().from(users).where(eq(users.workosId, userWorkosId)).limit(1)
      if (!userRows[0] && !deleted) {
        const remoteUser = await WorkosApiClient.fromEnv(env).getUser(userWorkosId)
        await db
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
          .onConflictDoNothing()
        userRows = await db.select().from(users).where(eq(users.workosId, userWorkosId)).limit(1)
      }

      const user = userRows[0]
      if (!user) {
        outcome = 'user_deleted'
      } else {
        const existingByWorkos = await db
          .select()
          .from(organizationMemberships)
          .where(eq(organizationMemberships.workosId, workosId))
          .limit(1)
        const existingLive =
          existingByWorkos[0] ??
          (
            await db
              .select()
              .from(organizationMemberships)
              .where(
                and(
                  eq(organizationMemberships.organizationId, org.id),
                  eq(organizationMemberships.userId, user.id),
                  isNull(organizationMemberships.workosDeletedAt),
                ),
              )
              .limit(1)
          )[0]

        const roleObj = asRecord(data.role)
        const roleSlug = asString(roleObj?.slug) ?? asString(data.role_slug) ?? existingLive?.role ?? 'receptionist'
        const statusRaw = asString(data.status)
        const status = statusRaw === 'active' || statusRaw === 'inactive' || statusRaw === 'pending' ? statusRaw : 'active'

        if (deleted) {
          if (existingLive) {
            await db
              .update(organizationMemberships)
              .set({ workosDeletedAt: occurredAt, workosUpdatedAt: occurredAt, updatedAt: nowIso })
              .where(eq(organizationMemberships.id, existingLive.id))
          }
          outcome = 'deleted'
        } else if (existingLive) {
          await db
            .update(organizationMemberships)
            .set({
              workosId,
              role: roleSlug,
              status,
              workosUpdatedAt: occurredAt,
              syncedAt: nowIso,
              updatedAt: nowIso,
            })
            .where(eq(organizationMemberships.id, existingLive.id))
          outcome = 'updated'
        } else {
          await db.insert(organizationMemberships).values({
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
          })
          outcome = 'created'
        }
      }
    }
  }

  return finishEvent(db, eventId, outcome, nowIso)
}

async function finishEvent(db: AppDb, eventId: string, outcome: string, nowIso: string): Promise<string> {
  const status = IGNORED_OUTCOMES.has(outcome) ? 'ignored' : 'processed'
  await db
    .update(workosEvents)
    .set({
      status,
      outcome,
      attempts: 1,
      lastError: null,
      processedAt: nowIso,
      updatedAt: nowIso,
    })
    .where(eq(workosEvents.id, eventId))
  return status
}

export const webhookRoutes = new Hono<AppContext>()

webhookRoutes.post('/workos', async (c) => {
  const secret = requireWebhookSecret(c.env)
  const contentLength = Number.parseInt(c.req.header('Content-Length') ?? '0', 10)
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    throw new ApiError(413, 'bad_request', `The webhook body is larger than ${MAX_BODY_BYTES} bytes.`)
  }
  const body = await c.req.text()
  if (new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES) {
    throw new ApiError(413, 'bad_request', `The webhook body is larger than ${MAX_BODY_BYTES} bytes.`)
  }

  const now = c.get('now')
  await verifyWorkosWebhookSignature(body, c.req.header('WorkOS-Signature'), secret, now)

  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw new ApiError(400, 'bad_request', 'The body is not valid JSON.')
  }
  const doc = asRecord(parsed)
  if (!doc) {
    throw new ApiError(400, 'bad_request', 'The body is not a JSON object.')
  }

  const workosId = asString(doc.id)
  const eventType = asString(doc.event)
  const data = asRecord(doc.data)
  const createdAtRaw = asString(doc.created_at)
  const parsedTime = createdAtRaw ? new Date(createdAtRaw) : null
  if (!workosId || !ID_RE.test(workosId) || !eventType || !EVENT_RE.test(eventType) || !data || !parsedTime || Number.isNaN(parsedTime.getTime())) {
    throw new ApiError(400, 'bad_request', 'The body is not a WorkOS event.')
  }

  const db = c.get('db')
  const occurredAt = parsedTime.toISOString()
  const nowIso = now.toISOString()
  const subjectId = asString(data.id)
  const organizationWorkosId = eventType.startsWith('organization.') ? subjectId : asString(data.organization_id)

  const existing = await db.select().from(workosEvents).where(eq(workosEvents.workosId, workosId)).limit(1)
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
  await db.insert(workosEvents).values({
    id,
    workosId,
    eventType,
    subjectId,
    organizationWorkosId,
    occurredAt,
    payload: JSON.stringify(doc),
    status: 'pending',
    attempts: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  let status = 'pending'
  try {
    status = await applyWorkosEvent(db, c.env, id, eventType, data, occurredAt, nowIso)
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 2000) : String(error)
    await db
      .update(workosEvents)
      .set({ status: 'failed', attempts: 1, lastError: message, processedAt: null, updatedAt: nowIso })
      .where(eq(workosEvents.id, id))
    status = 'failed'
  }

  return c.json({
    data: {
      id: workosId,
      event: eventType,
      status,
      duplicate: false,
    },
  })
})
