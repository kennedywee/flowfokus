import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { locations, members, type OccurrenceRow, saleLineItems, sales, type StoredAttendee } from '../../db/schema.ts'
import type { OrganizationRow } from '../../env.ts'
import { apiError } from '../../http/errors.ts'
import { assertSameFingerprint, requestFingerprint } from '../../http/idempotency.ts'
import { loadPriceWithProductAndVariant } from '../queries.ts'
import {
  buildAttendeeEntries,
  MAX_ATTENDEES,
  prepareSaleNumber,
  type PriceLineSnapshot,
  resolveTicketOccurrence,
  snapshotPriceLine,
} from './shared.ts'

const MAX_LINES = 20

export const recordDeskSale = Effect.fn('Sales.recordDeskSale')(function* (
  organization: OrganizationRow,
  actorUserId: string,
  idempotencyKey: string,
  input: {
    memberId: string
    locationId: string
    priceId?: string | null
    lines?: { price_id: string; quantity?: number }[] | null
    occurrenceId?: string | null
    quantity?: number
    attendees?: unknown
  },
  nowIso: string,
) {
  const database = yield* Database
  const requested =
    input.lines !== undefined && input.lines !== null
      ? input.lines.map((l) => ({ price_id: l.price_id, quantity: l.quantity ?? 1 }))
      : [{ price_id: input.priceId ?? '', quantity: input.quantity ?? 1 }]

  const fp = yield* requestFingerprint({
    member_id: input.memberId,
    location_id: input.locationId,
    requested,
    occurrence_id: input.occurrenceId ?? null,
    attendees: input.attendees ?? null,
  })

  const existing = yield* database.query((db) =>
    db
      .select()
      .from(sales)
      .where(and(eq(sales.organizationId, organization.id), eq(sales.idempotencyKey, idempotencyKey)))
      .limit(1),
  )
  if (existing[0]) {
    yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { saleId: existing[0].id, created: false }
  }

  const [memberRows, locationRows] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .select()
          .from(members)
          .where(and(eq(members.organizationId, organization.id), eq(members.id, input.memberId)))
          .limit(1),
      ),
      database.query((db) =>
        db
          .select()
          .from(locations)
          .where(and(eq(locations.organizationId, organization.id), eq(locations.id, input.locationId)))
          .limit(1),
      ),
    ],
    { concurrency: 'unbounded' },
  )

  const errors: Record<string, string[]> = {}
  if (!memberRows[0]) errors.member_id = ['was not found']
  if (!locationRows[0]) errors.location_id = ['was not found']
  if (requested.length === 0) errors.lines = ['must include a product']
  if (requested.length > MAX_LINES) errors.lines = [`can hold up to ${MAX_LINES} products`]
  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Sale is invalid.', errors)
  }

  const member = memberRows[0]!
  const seenPrices = new Set<string>()
  const resolvedLines: PriceLineSnapshot[] = []

  for (const req of requested) {
    if (seenPrices.has(req.price_id)) {
      return yield* apiError(422, 'validation_failed', 'Sale is invalid.', {
        lines: ['list each price once. Change its quantity instead.'],
      })
    }
    seenPrices.add(req.price_id)

    const match = yield* loadPriceWithProductAndVariant(organization.id, req.price_id)
    if (!match) {
      return yield* apiError(422, 'validation_failed', 'Sale is invalid.', {
        [input.lines ? 'lines' : 'price_id']: ['was not found'],
      })
    }
    if (!match.price.available || match.price.archivedAt !== null || match.variant.archivedAt !== null) {
      return yield* apiError(422, 'price_unavailable', 'This price is archived or not available for new sales.')
    }
    if (!Number.isInteger(req.quantity) || req.quantity < 1 || req.quantity > MAX_ATTENDEES) {
      return yield* apiError(422, 'validation_failed', 'Sale is invalid.', {
        lines: [`quantity must be between 1 and ${MAX_ATTENDEES}`],
      })
    }
    if (req.quantity > 1 && match.product.kind === 'membership') {
      return yield* apiError(422, 'validation_failed', 'Sale is invalid.', {
        lines: ['quantity must be 1 for a membership'],
      })
    }
    resolvedLines.push(
      yield* snapshotPriceLine(organization.id, match.price, match.product, match.variant, req.quantity),
    )
  }

  const membershipCount = resolvedLines.filter((l) => l.terms.kind === 'membership').length
  if (membershipCount > 1) {
    return yield* apiError(422, 'validation_failed', 'Sale is invalid.', { lines: ['can hold one membership'] })
  }
  const hasTicket = resolvedLines.some((l) => l.terms.kind === 'ticket')
  if (resolvedLines.length > 1 && hasTicket) {
    return yield* apiError(422, 'validation_failed', 'Sale is invalid.', {
      lines: ['can hold a ticket only on its own'],
    })
  }

  const firstLine = resolvedLines[0]!
  let occurrence: OccurrenceRow | null = null
  if (resolvedLines.length === 1) {
    occurrence = yield* resolveTicketOccurrence(
      organization.id,
      firstLine.terms.kind,
      firstLine.variantId,
      input.occurrenceId ?? null,
      nowIso,
    )
  } else if (input.occurrenceId) {
    return yield* apiError(422, 'occurrence_required', 'Only a ticket is sold for a time.')
  }

  let attendeeList: StoredAttendee[] = []
  if (occurrence) {
    attendeeList = yield* buildAttendeeEntries(member, firstLine.quantity, input.attendees, true)
  } else if (input.attendees !== undefined && input.attendees !== null) {
    return yield* apiError(422, 'attendees_invalid', 'Only a ticket names who comes to each spot.')
  }

  const totalMinor = resolvedLines.reduce((sum, l) => sum + l.totalMinor, 0)
  const { sequence, number, advanceStatement } = yield* prepareSaleNumber(organization.id, nowIso)
  const saleId = crypto.randomUUID()

  yield* database.batch((db) => [
    advanceStatement(db),
    db.insert(sales).values({
      id: saleId,
      organizationId: organization.id,
      memberId: member.id,
      locationId: input.locationId,
      createdByUserId: actorUserId,
      currency: firstLine.currency,
      totalMinor,
      paidMinor: 0,
      refundedMinor: 0,
      purchasedAt: nowIso,
      idempotencyKey,
      requestFingerprint: fp,
      channel: 'desk',
      occurrenceId: occurrence?.id ?? null,
      attendees: attendeeList,
      numberSequence: sequence,
      number,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    ...resolvedLines.map((line) =>
      db.insert(saleLineItems).values({
        id: crypto.randomUUID(),
        organizationId: organization.id,
        saleId,
        priceId: line.priceId,
        productId: line.productId,
        variantId: line.variantId,
        productName: line.productName,
        variantName: line.variantName,
        priceLabel: line.priceLabel,
        quantity: line.quantity,
        unitAmountMinor: line.unitAmountMinor,
        totalMinor: line.totalMinor,
        currency: line.currency,
        terms: line.terms,
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
    ),
  ])

  return { saleId, created: true }
})
