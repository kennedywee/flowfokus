import { and, eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { prices, productBenefits, products, productVariants } from '../../db/schema.ts'
import { requireProgramById } from '../../domain/queries.ts'
import type { AppContext } from '../../env.ts'
import { getStaffOrganization, requirePermission } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import {
  assertSameFingerprint,
  readJsonObject,
  requestFingerprint,
  replayOnKeyCollision,
  requireIdempotencyKey,
} from '../../http/idempotency.ts'
import { effectHandler } from '../../http/runtime.ts'
import { loadProgramDetail } from './shared.ts'

export const staffProgramTicketRoutes = new Hono<AppContext>()

staffProgramTicketRoutes.post(
  '/programs/:program_id/tickets',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const idempotencyKey = yield* requireIdempotencyKey(c)
      const body = yield* readJsonObject(c)
      const now = yield* DateTime.now
      const program = yield* requireProgramById(organization.id, c.req.param('program_id'))

      const label = Predicate.isString(body.label) ? body.label.trim() : ''
      const amountMinor = body.amount_minor
      const fp = yield* requestFingerprint({ program_id: program.id, label, amount_minor: amountMinor })

      const existing = yield* database.query((db) =>
        db
          .select()
          .from(prices)
          .where(and(eq(prices.organizationId, organization.id), eq(prices.idempotencyKey, idempotencyKey)))
          .limit(1),
      )
      if (existing[0]) {
        yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
        const detail = yield* loadProgramDetail(organization, program.id, now)
        return c.json({ data: detail }, 200)
      }

      const errors: Record<string, string[]> = {}
      if (!label) errors.label = ["can't be blank"]
      if (!Predicate.isNumber(amountMinor) || !Number.isInteger(amountMinor) || amountMinor < 0) {
        errors.amount_minor = ['must be greater than or equal to 0']
      }
      if (Object.keys(errors).length > 0) {
        return yield* apiError(422, 'validation_failed', 'Price is invalid.', errors)
      }

      const nowIso = DateTime.formatIso(now)
      const ticketProductRows = yield* database.query((db) =>
        db
          .select()
          .from(products)
          .where(
            and(
              eq(products.organizationId, organization.id),
              eq(products.kind, 'ticket'),
              eq(products.programId, program.id),
            ),
          )
          .limit(1),
      )

      const validAmount = amountMinor as number
      if (ticketProductRows[0]) {
        const productId = ticketProductRows[0].id
        const vRows = yield* database.query((db) =>
          db
            .select()
            .from(productVariants)
            .where(and(eq(productVariants.organizationId, organization.id), eq(productVariants.productId, productId))),
        )
        const variantId = (vRows.find((v) => v.archivedAt === null) ?? vRows[0])!.id
        yield* database.query((db) =>
          db.insert(prices).values({
            id: crypto.randomUUID(),
            organizationId: organization.id,
            productId,
            variantId,
            label,
            amountMinor: validAmount,
            currency: organization.currency,
            durationDays: null,
            available: true,
            idempotencyKey,
            requestFingerprint: fp,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        )
      } else {
        const productId = crypto.randomUUID()
        const variantId = crypto.randomUUID()
        yield* database.batch((db) => [
          db.insert(products).values({
            id: productId,
            organizationId: organization.id,
            name: `${program.name} ticket`,
            description: `Entry to one ${program.kind.replace('_', ' ')} of ${program.name}.`,
            kind: 'ticket',
            published: true,
            position: 0,
            programId: program.id,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          db.insert(productVariants).values({
            id: variantId,
            organizationId: organization.id,
            productId,
            name: null,
            position: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          db.insert(productBenefits).values({
            id: crypto.randomUUID(),
            organizationId: organization.id,
            productId,
            variantId,
            locationId: program.locationId,
            kind: 'program_access',
            name: `Entry to ${program.name}`,
            usageLimit: 1,
            programIds: [program.id],
            programKind: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          db.insert(prices).values({
            id: crypto.randomUUID(),
            organizationId: organization.id,
            productId,
            variantId,
            label,
            amountMinor: validAmount,
            currency: organization.currency,
            durationDays: null,
            available: true,
            idempotencyKey,
            requestFingerprint: fp,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        ])
      }

      const detail = yield* loadProgramDetail(organization, program.id, now)
      return c.json({ data: detail }, 201)
    }).pipe(replayOnKeyCollision),
  ),
)
