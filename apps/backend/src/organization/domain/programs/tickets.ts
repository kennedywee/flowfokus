import { and, eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { assertSameFingerprint, requestFingerprint } from '../../../http/idempotency.ts'
import { Database, transact } from '../../db/client.ts'
import { prices, productBenefits, products, productVariants } from '../../db/schema.ts'
import { requireProgramById } from '../queries.ts'

export const createTicketPrice = Effect.fn('Programs.createTicketPrice')(function* (
  { id: organizationId, currency }: { id: string; currency: string },
  programId: string,
  idempotencyKey: string,
  body: Record<string, unknown>,
  now: DateTime.Utc,
) {
  const database = yield* Database
  const program = yield* requireProgramById(organizationId, programId)
  const label = Predicate.isString(body.label) ? body.label.trim() : ''
  const amountMinor = body.amount_minor
  const fingerprint = requestFingerprint({ program_id: program.id, label, amount_minor: amountMinor })

  const [existing] = yield* database.query((db) =>
    db
      .select()
      .from(prices)
      .where(and(eq(prices.organizationId, organizationId), eq(prices.idempotencyKey, idempotencyKey)))
      .limit(1),
  )
  if (existing) {
    yield* assertSameFingerprint(existing.requestFingerprint, fingerprint)
    return { created: false }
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
          eq(products.organizationId, organizationId),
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
        .where(and(eq(productVariants.organizationId, organizationId), eq(productVariants.productId, productId))),
    )
    const variantId = (vRows.find((v) => v.archivedAt === null) ?? vRows[0])!.id
    yield* database.query((db) =>
      db.insert(prices).values({
        id: crypto.randomUUID(),
        organizationId: organizationId,
        productId,
        variantId,
        label,
        amountMinor: validAmount,
        currency: currency,
        durationDays: null,
        available: true,
        idempotencyKey,
        requestFingerprint: fingerprint,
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
        organizationId: organizationId,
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
        organizationId: organizationId,
        productId,
        name: null,
        position: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
      db.insert(productBenefits).values({
        id: crypto.randomUUID(),
        organizationId: organizationId,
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
        organizationId: organizationId,
        productId,
        variantId,
        label,
        amountMinor: validAmount,
        currency: currency,
        durationDays: null,
        available: true,
        idempotencyKey,
        requestFingerprint: fingerprint,
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
    ])
  }

  return { created: true }
}, transact)
