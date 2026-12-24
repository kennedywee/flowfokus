import { and, eq, inArray } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Database, transact } from '../../db/client.ts'
import { locations, members, type OccurrenceRow, saleLineItems, sales, type StoredAttendee } from '../../db/schema.ts'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { assertSameFingerprint, requestFingerprint } from '../../../http/idempotency.ts'
import { claimOpenTime, type OpenTime } from '../availability/index.ts'
import { countTakenSpots } from '../bookings/index.ts'
import { byStaff, recordSaleEvent } from '../events/index.ts'
import { runEventAutomations } from '../objects/events.ts'
import { loadPriceWithProductAndVariant } from '../queries.ts'
import { takeSaleNumber } from './numbering.ts'
import {
  buildAttendeeEntries,
  MAX_ATTENDEES,
  type PriceLineSnapshot,
  resolveTicketOccurrence,
  snapshotPriceLine,
} from './shared.ts'

const MAX_LINES = 20

type DeskSale = Parameters<typeof addDeskSale>

export const addDeskSale = Effect.fn('Sales.addDeskSale')(function* (
  organization: OrganizationRow,
  actorUserId: string,
  idempotencyKey: string,
  input: {
    memberId: string
    locationId: string
    priceId?: string | null
    lines?: { price_id: string; quantity?: number }[] | null
    occurrenceId?: string | null
    openTime?: OpenTime | null
    quantity?: number
    attendees?: unknown
  },
  now: DateTime.Utc,
) {
  const nowIso = DateTime.formatIso(now)
  const database = yield* Database
  const requested =
    input.lines !== undefined && input.lines !== null
      ? input.lines.map((l) => ({ price_id: l.price_id, quantity: l.quantity ?? 1 }))
      : [{ price_id: input.priceId ?? '', quantity: input.quantity ?? 1 }]

  const fp = requestFingerprint({
    member_id: input.memberId,
    location_id: input.locationId,
    requested,
    occurrence_id: input.occurrenceId ?? null,
    attendees: input.attendees ?? null,
    ...(input.openTime ? { open_time: input.openTime } : {}),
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
    return { saleId: existing[0].id, created: false, paid: false }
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
    const line = yield* snapshotPriceLine(organization.id, match.price, match.product, match.variant, req.quantity)
    if (req.quantity > 1 && line.terms.kind === 'pass' && !line.terms.benefits.some((b) => b.usage_limit !== null)) {
      return yield* apiError(422, 'validation_failed', 'Sale is invalid.', {
        lines: ['quantity must be 1 for a pass without a use limit'],
      })
    }
    resolvedLines.push(line)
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
  const occurrenceId =
    input.openTime && hasTicket
      ? yield* claimOpenTime(organization, input.openTime, member.id, now)
      : (input.occurrenceId ?? null)
  if (input.openTime && !hasTicket) {
    return yield* apiError(422, 'occurrence_required', 'Only a ticket is sold for a time.')
  }
  if (resolvedLines.length === 1) {
    occurrence = yield* resolveTicketOccurrence(
      organization.id,
      firstLine.terms.kind,
      firstLine.variantId,
      occurrenceId,
      nowIso,
    )
  } else if (input.occurrenceId) {
    return yield* apiError(422, 'occurrence_required', 'Only a ticket is sold for a time.')
  }

  let attendeeList: StoredAttendee[] = []
  if (occurrence) {
    attendeeList = yield* buildAttendeeEntries(member, firstLine.quantity, input.attendees, true)
    const memberIds = attendeeList.flatMap(({ member_id }) => member_id ?? [])
    const found = yield* database.query((db) =>
      db
        .select({ id: members.id })
        .from(members)
        .where(and(eq(members.organizationId, organization.id), inArray(members.id, memberIds))),
    )
    if (found.length !== memberIds.length) {
      return yield* apiError(422, 'attendees_invalid', 'An attendee was not found.')
    }
    if (occurrence.hostId) {
      const taken = yield* countTakenSpots(organization.id, occurrence.id, nowIso)
      if (taken + attendeeList.length > occurrence.capacity) {
        return yield* apiError(422, 'occurrence_full', 'This time does not have enough spots.')
      }
    }
  } else if (input.attendees !== undefined && input.attendees !== null) {
    return yield* apiError(422, 'attendees_invalid', 'Only a ticket names who comes to each spot.')
  }

  const totalMinor = resolvedLines.reduce((sum, l) => sum + l.totalMinor, 0)
  const saleId = crypto.randomUUID()
  const saleNumber = yield* takeSaleNumber(organization.id, nowIso)

  yield* database.batch((db) => [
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
      ...saleNumber,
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

  const paid = totalMinor === 0
  const save = { actor: byStaff(actorUserId), nowIso }
  yield* recordSaleEvent(organization.id, 'sale.created', saleId, save)
  if (paid) yield* recordSaleEvent(organization.id, 'sale.paid', saleId, save)
  return { saleId, created: true, paid }
}, transact)

export const recordDeskSale = Effect.fn('Sales.recordDeskSale')(function* (...sale: DeskSale) {
  const added = yield* addDeskSale(...sale)
  const [organization, , , , now] = sale
  if (added.paid) yield* runEventAutomations(organization, { kind: 'sale.paid', saleId: added.saleId }, DateTime.formatIso(now))
  return added
}, transact)
