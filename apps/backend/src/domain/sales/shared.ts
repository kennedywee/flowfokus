import { and, asc, eq, sql } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { type AppBatchItem, type AppDb, Database } from '../../db/client.ts'
import {
  occurrences,
  organizations,
  type PriceRow,
  productBenefits,
  type ProductRow,
  type ProductVariantRow,
  programs,
  type StoredAttendee,
  type StoredLineTerms,
} from '../../db/schema.ts'
import type { MemberRow } from '../../env.ts'
import { type ApiError, apiError } from '../../http/errors.ts'
import { benefitScopeCoversProgram } from '../queries.ts'

export const MAX_ATTENDEES = 10

export interface PriceLineSnapshot {
  priceId: string
  productId: string
  variantId: string
  productName: string
  variantName: string | null
  priceLabel: string
  quantity: number
  unitAmountMinor: number
  totalMinor: number
  currency: string
  terms: StoredLineTerms
}

export function addDaysIso(baseIso: string, days: number): string {
  return DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(baseIso), { days }))
}

export const prepareSaleNumber = Effect.fn('Sales.prepareSaleNumber')(function* (
  organizationId: string,
  nowIso: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
  )
  const org = rows[0]
  if (!org) return yield* apiError(404, 'not_found', 'The organization was not found.')
  const sequence = org.nextSaleNumber
  const number = `${org.saleNumberPrefix}${sequence}${org.saleNumberSuffix}`
  const advanceStatement = (db: AppDb): AppBatchItem =>
    db
      .update(organizations)
      .set({ nextSaleNumber: sql`${organizations.nextSaleNumber} + 1`, updatedAt: nowIso })
      .where(eq(organizations.id, organizationId))
  return { sequence, number, advanceStatement }
})

export const resolveTicketOccurrence = Effect.fn('Sales.resolveTicketOccurrence')(function* (
  organizationId: string,
  productKind: string,
  variantId: string,
  occurrenceId: string | null,
  nowIso: string,
) {
  if (productKind !== 'ticket') {
    if (occurrenceId) return yield* apiError(422, 'occurrence_required', 'Only a ticket is sold for a time.')
    return null
  }
  if (!occurrenceId) {
    return yield* apiError(422, 'occurrence_required', 'Choose the time this ticket is for.')
  }

  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ occurrence: occurrences, program: programs })
      .from(occurrences)
      .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organizationId)))
      .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, occurrenceId)))
      .limit(1),
  )
  const match = rows[0]
  if (!match) return yield* apiError(422, 'occurrence_required', 'That time was not found.')

  const variantBenefits = yield* database.query((db) =>
    db
      .select()
      .from(productBenefits)
      .where(and(eq(productBenefits.organizationId, organizationId), eq(productBenefits.variantId, variantId))),
  )

  const covers = variantBenefits.some((b) => benefitScopeCoversProgram(b, match.program, { checkLocation: false }))
  if (variantBenefits.length > 0 && !covers) {
    return yield* apiError(422, 'occurrence_required', `This ticket is not for ${match.program.name}.`)
  }
  if (match.occurrence.cancelledAt !== null) {
    return yield* apiError(422, 'occurrence_unavailable', 'That time was cancelled.')
  }
  if (match.occurrence.endsAt <= nowIso) {
    return yield* apiError(422, 'occurrence_unavailable', 'That time has already ended.')
  }
  return match.occurrence
})

export const buildAttendeeEntries = Effect.fnUntraced(function* (
  buyer: MemberRow,
  quantity: number,
  rawEntries: unknown,
  allowOtherMembers: boolean,
): Effect.fn.Return<StoredAttendee[], ApiError> {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ATTENDEES) {
    return yield* apiError(422, 'attendees_invalid', `Choose from 1 to ${MAX_ATTENDEES} spots.`)
  }
  if (rawEntries === undefined || rawEntries === null) {
    if (quantity === 1) return [{ member_id: buyer.id }]
    return yield* apiError(422, 'attendees_invalid', 'Name who comes to each spot.')
  }
  if (!Array.isArray(rawEntries) || rawEntries.length !== quantity) {
    return yield* apiError(422, 'attendees_invalid', `List ${quantity} attendee(s) for ${quantity} spot(s).`)
  }

  const seenMembers = new Set<string>()
  const result: StoredAttendee[] = []
  for (const raw of rawEntries) {
    if (!Predicate.isObject(raw)) {
      return yield* apiError(422, 'attendees_invalid', 'Each attendee must be an object.')
    }
    const item = raw as Record<string, unknown>
    if (item.self === true) {
      if (seenMembers.has(buyer.id)) {
        return yield* apiError(422, 'attendees_invalid', 'Each member can take only one spot.')
      }
      seenMembers.add(buyer.id)
      result.push({ member_id: buyer.id })
    } else if (Predicate.isString(item.member_id) && item.member_id.trim()) {
      const mid = item.member_id.trim()
      if (!allowOtherMembers && mid !== buyer.id) {
        return yield* apiError(422, 'attendees_invalid', 'Online buyers can name only themselves and guests.')
      }
      if (seenMembers.has(mid)) {
        return yield* apiError(422, 'attendees_invalid', 'Each member can take only one spot.')
      }
      seenMembers.add(mid)
      result.push({ member_id: mid })
    } else {
      const guestName = Predicate.isString(item.guest_name) ? item.guest_name.trim() : ''
      const guestEmail =
        Predicate.isString(item.guest_email) && item.guest_email.trim() ? item.guest_email.trim() : null
      if (!guestName) {
        return yield* apiError(422, 'attendees_invalid', 'Each guest needs a name.')
      }
      result.push({ guest_name: guestName, guest_email: guestEmail })
    }
  }
  return result
})

export const snapshotPriceLine = Effect.fn('Sales.snapshotPriceLine')(function* (
  organizationId: string,
  priceRow: PriceRow,
  productRow: ProductRow,
  variantRow: ProductVariantRow,
  quantity: number,
) {
  const database = yield* Database
  const benefitRows = yield* database.query((db) =>
    db
      .select()
      .from(productBenefits)
      .where(and(eq(productBenefits.organizationId, organizationId), eq(productBenefits.variantId, variantRow.id)))
      .orderBy(asc(productBenefits.createdAt)),
  )

  const terms: StoredLineTerms = {
    kind: productRow.kind,
    duration_days: priceRow.durationDays,
    benefits: benefitRows.map((b) => ({
      kind: b.kind,
      name: b.name,
      usage_limit: b.usageLimit,
      location_id: b.locationId,
      program_ids: b.programIds,
      program_kind: b.programKind,
    })),
  }

  const snapshot: PriceLineSnapshot = {
    priceId: priceRow.id,
    productId: productRow.id,
    variantId: variantRow.id,
    productName: productRow.name,
    variantName: variantRow.name,
    priceLabel: priceRow.label,
    quantity,
    unitAmountMinor: priceRow.amountMinor,
    totalMinor: priceRow.amountMinor * quantity,
    currency: priceRow.currency,
    terms,
  }
  return snapshot
})
