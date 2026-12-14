import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gt, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../db/client.ts'
import {
  bookings,
  entitlements,
  entitlementUsages,
  locations,
  members,
  occurrences,
  organizationMemberships,
  prices,
  products,
  productVariants,
  programHosts,
  programs,
  users,
} from '../db/schema.ts'
import type { MemberRow, OrganizationRow } from '../env.ts'
import { formatActorName } from '../http/auth.ts'
import { apiError } from '../http/errors.ts'
import { benefitScopeCoversProgram, fillingBookingCondition } from './queries.ts'
import {
  serializeBookings,
  serializeEntitlement,
  serializePrice,
  toProgramKind,
} from './serializers.ts'

function entitlementCoversOccurrence(
  entitlement: typeof entitlements.$inferSelect,
  occurrence: typeof occurrences.$inferSelect,
  program: typeof programs.$inferSelect,
): boolean {
  if (entitlement.revokedAt !== null) return false
  if (!(entitlement.startsAt <= occurrence.startsAt && occurrence.startsAt < entitlement.endsAt)) return false
  if (entitlement.occurrenceId !== null && entitlement.occurrenceId !== occurrence.id) return false
  return benefitScopeCoversProgram(entitlement, program)
}

function entitlementIsUsable(entitlement: typeof entitlements.$inferSelect): boolean {
  return entitlement.usageLimit === null || entitlement.usedCount < entitlement.usageLimit
}

export const countFillingBookings = Effect.fn('Bookings.countFillingBookings')(function* (
  organizationId: string,
  occurrenceId: string,
  nowIso: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ id: bookings.id })
      .from(bookings)
      .where(and(fillingBookingCondition(organizationId, nowIso), eq(bookings.occurrenceId, occurrenceId))),
  )
  return rows.length
})

export const releaseExpiredHoldForMember = Effect.fn('Bookings.releaseExpiredHoldForMember')(function* (
  organizationId: string,
  occurrenceId: string,
  memberId: string,
  nowIso: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(bookings)
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          eq(bookings.occurrenceId, occurrenceId),
          eq(bookings.memberId, memberId),
          isNull(bookings.cancelledAt),
        ),
      )
      .limit(1),
  )
  const live = rows[0]
  if (!live) return null
  if (live.confirmedAt === null && live.heldUntil !== null && live.heldUntil <= nowIso) {
    yield* database.query((db) =>
      db
        .update(bookings)
        .set({
          cancelledAt: nowIso,
          cancelReason: 'The checkout expired before payment.',
          updatedAt: nowIso,
        })
        .where(eq(bookings.id, live.id)),
    )
    return null
  }
  return live
})

export const loadProgramHostsMap = Effect.fn('Bookings.loadProgramHostsMap')(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({
        programId: programHosts.programId,
        membershipId: organizationMemberships.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
      })
      .from(programHosts)
      .innerJoin(
        organizationMemberships,
        and(
          eq(organizationMemberships.id, programHosts.organizationMembershipId),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(eq(programHosts.organizationId, organizationId))
      .orderBy(asc(programHosts.position), asc(programHosts.createdAt)),
  )

  const map = new Map<string, { id: string; name: string }[]>()
  for (const row of rows) {
    const list = map.get(row.programId) ?? []
    list.push({ id: row.membershipId, name: formatActorName(row) })
    map.set(row.programId, list)
  }
  return map
})

export const loadTicketPricesForProgram = Effect.fn('Bookings.loadTicketPricesForProgram')(function* (
  organizationId: string,
  programId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ price: prices })
      .from(prices)
      .innerJoin(
        products,
        and(
          eq(products.id, prices.productId),
          eq(products.organizationId, organizationId),
          eq(products.kind, 'ticket'),
          eq(products.programId, programId),
        ),
      )
      .innerJoin(
        productVariants,
        and(
          eq(productVariants.id, prices.variantId),
          eq(productVariants.organizationId, organizationId),
          isNull(productVariants.archivedAt),
        ),
      )
      .where(
        and(eq(prices.organizationId, organizationId), eq(prices.available, true), isNull(prices.archivedAt)),
      )
      .orderBy(asc(prices.amountMinor), asc(prices.createdAt)),
  )

  return rows.map(({ price }) => serializePrice(price))
})

export const loadOccurrenceRoster = Effect.fn('Bookings.loadOccurrenceRoster')(function* (
  organizationId: string,
  occurrenceId: string,
  nowIso: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({
        occurrence: occurrences,
        program: programs,
        location: locations,
      })
      .from(occurrences)
      .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organizationId)))
      .innerJoin(locations, and(eq(locations.id, programs.locationId), eq(locations.organizationId, organizationId)))
      .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, occurrenceId)))
      .limit(1),
  )
  const match = rows[0]
  if (!match) return yield* apiError(404, 'not_found', 'The record was not found.')

  const [occBookings, hostsMap] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(and(eq(bookings.organizationId, organizationId), eq(bookings.occurrenceId, occurrenceId)))
          .orderBy(asc(bookings.createdAt), asc(bookings.id)),
      ),
      loadProgramHostsMap(organizationId),
    ],
    { concurrency: 'unbounded' },
  )

  const taken = occBookings.filter(
    (b) => b.cancelledAt === null && (b.confirmedAt !== null || (b.heldUntil !== null && b.heldUntil > nowIso)),
  ).length
  const spotsLeft = Math.max(match.occurrence.capacity - taken, 0)
  const cancelled = match.occurrence.cancelledAt !== null
  const started = match.occurrence.startsAt <= nowIso
  const hosts = hostsMap.get(match.program.id) ?? []
  const serialized = yield* serializeBookings(organizationId, occBookings, nowIso)

  const roster: Schemas['Roster'] = {
    id: match.occurrence.id,
    program_id: match.occurrence.programId,
    starts_at: match.occurrence.startsAt,
    ends_at: match.occurrence.endsAt,
    capacity: match.occurrence.capacity,
    spots_taken: taken,
    spots_left: spotsLeft,
    bookable: !cancelled && !started && spotsLeft > 0,
    cancelled_at: match.occurrence.cancelledAt,
    cancel_reason: match.occurrence.cancelReason,
    program: {
      id: match.program.id,
      name: match.program.name,
      description: match.program.description,
      kind: toProgramKind(match.program.kind) ?? 'group_class',
      location_id: match.program.locationId,
      location_name: match.location.name,
      capacity: match.program.capacity,
      duration_minutes: match.program.durationMinutes,
      host_name: hosts.length > 0 ? hosts.map((h) => h.name).join(', ') : null,
      hosts,
      published: match.program.published,
      created_at: match.program.createdAt,
    },
    bookings: serialized.staff,
  }
  return roster
})

export const getMemberRightsForOccurrence = Effect.fn('Bookings.getMemberRightsForOccurrence')(function* (
  organizationId: string,
  memberId: string,
  occurrence: typeof occurrences.$inferSelect,
  program: typeof programs.$inferSelect,
  nowIso: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(entitlements)
      .where(
        and(
          eq(entitlements.organizationId, organizationId),
          eq(entitlements.memberId, memberId),
          eq(entitlements.kind, 'program_access'),
          isNull(entitlements.revokedAt),
          gt(entitlements.endsAt, occurrence.startsAt),
        ),
      )
      .orderBy(asc(entitlements.endsAt), asc(entitlements.id)),
  )

  return rows
    .filter((row) => entitlementCoversOccurrence(row, occurrence, program) && entitlementIsUsable(row))
    .map((row) => serializeEntitlement(row, nowIso))
})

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

  const taken = yield* countFillingBookings(organization.id, occurrenceId, nowIso)
  if (taken >= match.occurrence.capacity) {
    return yield* apiError(422, 'occurrence_full', 'This time is full.')
  }

  const bookingId = crypto.randomUUID()
  const usageId = crypto.randomUUID()
  yield* database.query((db) =>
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
  )
  yield* database.query((db) =>
    db
      .update(entitlements)
      .set({ usedCount: entitlement.usedCount + 1, updatedAt: nowIso })
      .where(eq(entitlements.id, entitlement.id)),
  )
  yield* database.query((db) =>
    db.insert(entitlementUsages).values({
      id: usageId,
      organizationId: organization.id,
      entitlementId: entitlement.id,
      bookingId,
      usedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
  )

  return { bookingId, occurrenceId, created: true }
})

export const cancelBookingRecord = Effect.fn('Bookings.cancelBookingRecord')(function* (
  organizationId: string,
  booking: typeof bookings.$inferSelect,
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

  yield* database.query((db) =>
    db
      .update(bookings)
      .set({
        cancelledAt: options.nowIso,
        cancelReason: reason || 'Cancelled.',
        cancelledByUserId: options.actorUserId,
        updatedAt: options.nowIso,
      })
      .where(eq(bookings.id, booking.id)),
  )

  if (options.returnUse && booking.confirmedAt !== null && booking.attendedAt === null) {
    const usageRows = yield* database.query((db) =>
      db
        .select()
        .from(entitlementUsages)
        .where(and(eq(entitlementUsages.organizationId, organizationId), eq(entitlementUsages.bookingId, booking.id)))
        .limit(1),
    )
    const usage = usageRows[0]
    if (usage && usage.returnedAt === null) {
      yield* database.query((db) =>
        db
          .update(entitlementUsages)
          .set({ returnedAt: options.nowIso, updatedAt: options.nowIso })
          .where(eq(entitlementUsages.id, usage.id)),
      )
      const entRows = yield* database.query((db) =>
        db.select().from(entitlements).where(eq(entitlements.id, usage.entitlementId)).limit(1),
      )
      const ent = entRows[0]
      if (ent && ent.usedCount > 0) {
        yield* database.query((db) =>
          db
            .update(entitlements)
            .set({ usedCount: ent.usedCount - 1, updatedAt: options.nowIso })
            .where(eq(entitlements.id, ent.id)),
        )
      }
    }
  }

  return true
})

export const attendBookingRecord = Effect.fn('Bookings.attendBookingRecord')(function* (
  organizationId: string,
  booking: typeof bookings.$inferSelect,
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
})

export const cancelOccurrenceRecord = Effect.fn('Bookings.cancelOccurrenceRecord')(function* (
  organizationId: string,
  occurrence: typeof occurrences.$inferSelect,
  actorUserId: string,
  reason: string,
  nowIso: string,
) {
  if (occurrence.cancelledAt !== null) return false
  const trimmed = reason.trim()
  if (!trimmed) {
    return yield* apiError(422, 'validation_failed', 'Occurrence is invalid.', { cancel_reason: ["can't be blank"] })
  }
  const database = yield* Database
  yield* database.query((db) =>
    db
      .update(occurrences)
      .set({ cancelledAt: nowIso, cancelReason: trimmed, updatedAt: nowIso })
      .where(eq(occurrences.id, occurrence.id)),
  )

  const liveBookings = yield* database.query((db) =>
    db
      .select()
      .from(bookings)
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          eq(bookings.occurrenceId, occurrence.id),
          isNull(bookings.cancelledAt),
        ),
      )
      .orderBy(asc(bookings.id)),
  )

  for (const booking of liveBookings) {
    yield* cancelBookingRecord(organizationId, booking, {
      actorUserId,
      reason: `The time was cancelled: ${trimmed}`,
      nowIso,
      returnUse: true,
      byMember: false,
      force: true,
    })
  }
  return true
})

export const loadMemberById = Effect.fn('Bookings.loadMemberById')(function* (
  organizationId: string,
  memberId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(members)
      .where(and(eq(members.organizationId, organizationId), eq(members.id, memberId)))
      .limit(1),
  )
  const member = rows[0]
  if (!member) return yield* apiError(404, 'not_found', 'The record was not found.')
  return member
})
