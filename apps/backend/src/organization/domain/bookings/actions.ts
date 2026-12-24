import { and, eq, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database, transact } from '../../db/client.ts'
import {
  type BookingRow,
  bookings,
  entitlements,
  entitlementUsages,
  occurrences,
  programs,
} from '../../db/schema.ts'
import type { OrganizationRow } from '../../../directory/schema.ts'
import type { MemberRow } from '../../db/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { releaseOpenTimes } from '../availability/index.ts'
import { byStaffOrMember } from '../events/index.ts'
import { reportEvent } from '../objects/events.ts'
import { buildCancelStatements, loadReturnableUsages } from './cancel.ts'
import { countTakenSpots, releaseExpiredHoldForMember } from './occupancy.ts'
import { entitlementCoversOccurrence, entitlementIsUsable } from './rights.ts'

export const bookMemberWithEntitlement = Effect.fn('Bookings.bookMemberWithEntitlement')(function* (
  organization: OrganizationRow,
  member: MemberRow,
  occurrenceId: string,
  entitlementId: string,
  actorUserId: string | null,
  nowIso: string,
) {
  const database = yield* Database
  const occRows = yield* database.query((db) =>
    db
      .select({ occurrence: occurrences, program: programs })
      .from(occurrences)
      .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organization.id)))
      .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
      .limit(1),
  )
  const match = occRows[0]
  if (!match) return yield* apiError(404, 'not_found', 'The record was not found.')

  const existing = yield* releaseExpiredHoldForMember(organization.id, occurrenceId, member.id, nowIso)
  if (existing) {
    if (existing.entitlementId === entitlementId && existing.confirmedAt !== null) {
      return { bookingId: existing.id, occurrenceId, created: false }
    }
    return yield* apiError(422, 'booking_not_allowed', 'You already have a spot at this time.')
  }

  const entRows = yield* database.query((db) =>
    db
      .select()
      .from(entitlements)
      .where(
        and(
          eq(entitlements.organizationId, organization.id),
          eq(entitlements.memberId, member.id),
          eq(entitlements.id, entitlementId),
        ),
      )
      .limit(1),
  )
  const entitlement = entRows[0]
  if (!entitlement) {
    return yield* apiError(422, 'booking_not_allowed', 'Choose one of your passes or memberships.')
  }
  if (!entitlementCoversOccurrence(entitlement, match.occurrence, match.program)) {
    return yield* apiError(
      422,
      'booking_not_allowed',
      `This pass or membership does not include ${match.program.name} at this time.`,
    )
  }
  if (!entitlementIsUsable(entitlement)) {
    return yield* apiError(422, 'booking_not_allowed', 'This pass has no uses left.')
  }
  if (match.occurrence.cancelledAt !== null) {
    return yield* apiError(422, 'occurrence_unavailable', 'This time was cancelled.')
  }
  if (match.occurrence.startsAt <= nowIso) {
    return yield* apiError(422, 'occurrence_unavailable', 'This time has already started.')
  }

  const taken = yield* countTakenSpots(organization.id, occurrenceId, nowIso)
  if (taken >= match.occurrence.capacity) {
    return yield* apiError(422, 'occurrence_full', 'This time is full.')
  }

  const bookingId = crypto.randomUUID()
  const usageId = crypto.randomUUID()
  yield* database.batch((db) => [
    db.insert(bookings).values({
      id: bookingId,
      organizationId: organization.id,
      memberId: member.id,
      holderMemberId: member.id,
      occurrenceId,
      entitlementId: entitlement.id,
      bookedByUserId: actorUserId,
      confirmedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    db
      .update(entitlements)
      .set({ usedCount: sql`${entitlements.usedCount} + 1`, updatedAt: nowIso })
      .where(eq(entitlements.id, entitlement.id)),
    db.insert(entitlementUsages).values({
      id: usageId,
      organizationId: organization.id,
      entitlementId: entitlement.id,
      bookingId,
      usedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
  ])

  const actor = byStaffOrMember(actorUserId, member.id)
  yield* reportEvent(organization, { kind: 'booking.confirmed', bookingIds: [bookingId] }, { actor, nowIso })
  return { bookingId, occurrenceId, created: true }
}, transact)

export const cancelBookingRecord = Effect.fn('Bookings.cancelBookingRecord')(function* (
  organization: Pick<OrganizationRow, 'id' | 'timezone'>,
  booking: BookingRow,
  options: {
    actorUserId: string | null
    reason: string
    nowIso: string
    returnUse: boolean
    byMember?: boolean
    force?: boolean
  },
) {
  if (booking.cancelledAt !== null) return false
  const { id: organizationId } = organization

  const database = yield* Database
  const reason = options.reason.trim()
  if (!options.force) {
    if (!reason) return yield* apiError(422, 'booking_not_allowed', 'Give a reason.')
    if (options.byMember) {
      const occRows = yield* database.query((db) =>
        db
          .select()
          .from(occurrences)
          .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, booking.occurrenceId)))
          .limit(1),
      )
      if (occRows[0] && occRows[0].startsAt <= options.nowIso) {
        return yield* apiError(422, 'booking_not_allowed', 'This time has already started. Ask the front desk.')
      }
      if (booking.saleId !== null) {
        return yield* apiError(422, 'booking_not_allowed', 'Ticket bookings are changed at the front desk.')
      }
    }
    if (booking.attendedAt !== null) {
      return yield* apiError(422, 'booking_not_allowed', 'This member already attended.')
    }
  }

  const usages = options.returnUse ? yield* loadReturnableUsages(organizationId, [booking]) : undefined
  yield* database.batch((db) =>
    buildCancelStatements(db, booking, usages?.get(booking.id), {
      actorUserId: options.actorUserId,
      reason,
      nowIso: options.nowIso,
    }),
  )
  yield* releaseOpenTimes(organizationId, options.nowIso)
  if (booking.confirmedAt !== null) {
    const save = { actor: byStaffOrMember(options.actorUserId, booking.holderMemberId), nowIso: options.nowIso }
    yield* reportEvent(organization, { kind: 'booking.cancelled', bookingIds: [booking.id] }, save)
  }

  return true
}, transact)

export const attendBookingRecord = Effect.fn('Bookings.attendBookingRecord')(function* (
  organizationId: string,
  booking: BookingRow,
  actorUserId: string,
  nowIso: string,
) {
  if (booking.attendedAt !== null) return false
  if (booking.confirmedAt === null || booking.cancelledAt !== null) {
    return yield* apiError(422, 'booking_not_allowed', 'Only a confirmed booking can be marked present.')
  }
  const database = yield* Database
  const occRows = yield* database.query((db) =>
    db
      .select()
      .from(occurrences)
      .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, booking.occurrenceId)))
      .limit(1),
  )
  if (occRows[0]?.cancelledAt !== null) {
    return yield* apiError(422, 'booking_not_allowed', 'This time was cancelled.')
  }
  yield* database.query((db) =>
    db
      .update(bookings)
      .set({ attendedAt: nowIso, attendedByUserId: actorUserId, updatedAt: nowIso })
      .where(eq(bookings.id, booking.id)),
  )
  return true
}, transact)
