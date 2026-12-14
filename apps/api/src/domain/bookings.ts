import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gt, isNotNull, isNull, or } from 'drizzle-orm'
import type { AppDb } from '../db/client.ts'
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
import { ApiError } from '../http/errors.ts'
import {
  parseStringArray,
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
  if (entitlement.kind !== 'program_access') return false
  if (entitlement.revokedAt !== null) return false
  if (!(entitlement.startsAt <= occurrence.startsAt && occurrence.startsAt < entitlement.endsAt)) return false
  if (entitlement.locationId !== null && entitlement.locationId !== program.locationId) return false
  if (entitlement.occurrenceId !== null && entitlement.occurrenceId !== occurrence.id) return false

  const programIds = parseStringArray(entitlement.programIds)
  if (programIds.length > 0) return programIds.includes(program.id)
  if (entitlement.programKind !== null) return entitlement.programKind === program.kind
  return true
}

function entitlementIsUsable(entitlement: typeof entitlements.$inferSelect): boolean {
  return entitlement.usageLimit === null || entitlement.usedCount < entitlement.usageLimit
}

export async function countFillingBookings(
  db: AppDb,
  organizationId: string,
  occurrenceId: string,
  nowIso: string,
): Promise<number> {
  const rows = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(
      and(
        eq(bookings.organizationId, organizationId),
        eq(bookings.occurrenceId, occurrenceId),
        isNull(bookings.cancelledAt),
        or(isNotNull(bookings.confirmedAt), gt(bookings.heldUntil, nowIso)),
      ),
    )
  return rows.length
}

export async function releaseExpiredHoldForMember(
  db: AppDb,
  organizationId: string,
  occurrenceId: string,
  memberId: string,
  nowIso: string,
): Promise<typeof bookings.$inferSelect | null> {
  const rows = await db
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
    .limit(1)
  const live = rows[0]
  if (!live) return null
  if (live.confirmedAt === null && live.heldUntil !== null && live.heldUntil <= nowIso) {
    await db
      .update(bookings)
      .set({
        cancelledAt: nowIso,
        cancelReason: 'The checkout expired before payment.',
        updatedAt: nowIso,
      })
      .where(eq(bookings.id, live.id))
    return null
  }
  return live
}

export async function loadProgramHostsMap(
  db: AppDb,
  organizationId: string,
): Promise<Map<string, { id: string; name: string }[]>> {
  const rows = await db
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
    .orderBy(asc(programHosts.position), asc(programHosts.createdAt))

  const map = new Map<string, { id: string; name: string }[]>()
  for (const row of rows) {
    const list = map.get(row.programId) ?? []
    list.push({ id: row.membershipId, name: formatActorName(row) })
    map.set(row.programId, list)
  }
  return map
}

export async function loadTicketPricesForProgram(
  db: AppDb,
  organizationId: string,
  programId: string,
): Promise<Schemas['Price'][]> {
  const rows = await db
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
      and(
        eq(prices.organizationId, organizationId),
        eq(prices.available, true),
        isNull(prices.archivedAt),
      ),
    )
    .orderBy(asc(prices.amountMinor), asc(prices.createdAt))

  return rows.map(({ price }) => serializePrice(price))
}

export async function loadOccurrenceRoster(
  db: AppDb,
  organizationId: string,
  occurrenceId: string,
  nowIso: string,
): Promise<Schemas['Roster']> {
  const rows = await db
    .select({
      occurrence: occurrences,
      program: programs,
      location: locations,
    })
    .from(occurrences)
    .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organizationId)))
    .innerJoin(locations, and(eq(locations.id, programs.locationId), eq(locations.organizationId, organizationId)))
    .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, occurrenceId)))
    .limit(1)
  const match = rows[0]
  if (!match) throw new ApiError(404, 'not_found', 'The record was not found.')

  const [occBookings, hostsMap] = await Promise.all([
    db
      .select()
      .from(bookings)
      .where(and(eq(bookings.organizationId, organizationId), eq(bookings.occurrenceId, occurrenceId)))
      .orderBy(asc(bookings.createdAt), asc(bookings.id)),
    loadProgramHostsMap(db, organizationId),
  ])

  const taken = occBookings.filter(
    (b) => b.cancelledAt === null && (b.confirmedAt !== null || (b.heldUntil !== null && b.heldUntil > nowIso)),
  ).length
  const spotsLeft = Math.max(match.occurrence.capacity - taken, 0)
  const cancelled = match.occurrence.cancelledAt !== null
  const started = match.occurrence.startsAt <= nowIso
  const hosts = hostsMap.get(match.program.id) ?? []
  const serialized = await serializeBookings(db, organizationId, occBookings, nowIso)

  return {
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
}

export async function getMemberRightsForOccurrence(
  db: AppDb,
  organizationId: string,
  memberId: string,
  occurrence: typeof occurrences.$inferSelect,
  program: typeof programs.$inferSelect,
  nowIso: string,
): Promise<Schemas['Entitlement'][]> {
  const rows = await db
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
    .orderBy(asc(entitlements.endsAt), asc(entitlements.id))

  return rows
    .filter((row) => entitlementCoversOccurrence(row, occurrence, program) && entitlementIsUsable(row))
    .map((row) => serializeEntitlement(row, nowIso))
}

export async function bookMemberWithEntitlement(
  db: AppDb,
  organization: OrganizationRow,
  member: MemberRow,
  occurrenceId: string,
  entitlementId: string,
  actorUserId: string | null,
  nowIso: string,
): Promise<{ bookingId: string; occurrenceId: string; created: boolean }> {
  const occRows = await db
    .select({ occurrence: occurrences, program: programs })
    .from(occurrences)
    .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organization.id)))
    .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
    .limit(1)
  const match = occRows[0]
  if (!match) throw new ApiError(404, 'not_found', 'The record was not found.')

  const existing = await releaseExpiredHoldForMember(db, organization.id, occurrenceId, member.id, nowIso)
  if (existing) {
    if (existing.entitlementId === entitlementId && existing.confirmedAt !== null) {
      return { bookingId: existing.id, occurrenceId, created: false }
    }
    throw new ApiError(422, 'booking_not_allowed', 'You already have a spot at this time.')
  }

  const entRows = await db
    .select()
    .from(entitlements)
    .where(
      and(
        eq(entitlements.organizationId, organization.id),
        eq(entitlements.memberId, member.id),
        eq(entitlements.id, entitlementId),
      ),
    )
    .limit(1)
  const entitlement = entRows[0]
  if (!entitlement) {
    throw new ApiError(422, 'booking_not_allowed', 'Choose one of your passes or memberships.')
  }
  if (!entitlementCoversOccurrence(entitlement, match.occurrence, match.program)) {
    throw new ApiError(
      422,
      'booking_not_allowed',
      `This pass or membership does not include ${match.program.name} at this time.`,
    )
  }
  if (!entitlementIsUsable(entitlement)) {
    throw new ApiError(422, 'booking_not_allowed', 'This pass has no uses left.')
  }
  if (match.occurrence.cancelledAt !== null) {
    throw new ApiError(422, 'occurrence_unavailable', 'This time was cancelled.')
  }
  if (match.occurrence.startsAt <= nowIso) {
    throw new ApiError(422, 'occurrence_unavailable', 'This time has already started.')
  }

  const taken = await countFillingBookings(db, organization.id, occurrenceId, nowIso)
  if (taken >= match.occurrence.capacity) {
    throw new ApiError(422, 'occurrence_full', 'This time is full.')
  }

  const bookingId = crypto.randomUUID()
  const usageId = crypto.randomUUID()
  await db.insert(bookings).values({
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
  })
  await db
    .update(entitlements)
    .set({ usedCount: entitlement.usedCount + 1, updatedAt: nowIso })
    .where(eq(entitlements.id, entitlement.id))
  await db.insert(entitlementUsages).values({
    id: usageId,
    organizationId: organization.id,
    entitlementId: entitlement.id,
    bookingId,
    usedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  return { bookingId, occurrenceId, created: true }
}

export async function cancelBookingRecord(
  db: AppDb,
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
): Promise<boolean> {
  if (booking.cancelledAt !== null) return false

  const reason = options.reason.trim()
  if (!options.force) {
    if (!reason) throw new ApiError(422, 'booking_not_allowed', 'Give a reason.')
    if (options.byMember) {
      const occRows = await db
        .select()
        .from(occurrences)
        .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, booking.occurrenceId)))
        .limit(1)
      if (occRows[0] && occRows[0].startsAt <= options.nowIso) {
        throw new ApiError(422, 'booking_not_allowed', 'This time has already started. Ask the front desk.')
      }
      if (booking.saleId !== null) {
        throw new ApiError(422, 'booking_not_allowed', 'Ticket bookings are changed at the front desk.')
      }
    }
    if (booking.attendedAt !== null) {
      throw new ApiError(422, 'booking_not_allowed', 'This member already attended.')
    }
  }

  await db
    .update(bookings)
    .set({
      cancelledAt: options.nowIso,
      cancelReason: reason || 'Cancelled.',
      cancelledByUserId: options.actorUserId,
      updatedAt: options.nowIso,
    })
    .where(eq(bookings.id, booking.id))

  if (options.returnUse && booking.confirmedAt !== null && booking.attendedAt === null) {
    const usageRows = await db
      .select()
      .from(entitlementUsages)
      .where(and(eq(entitlementUsages.organizationId, organizationId), eq(entitlementUsages.bookingId, booking.id)))
      .limit(1)
    const usage = usageRows[0]
    if (usage && usage.returnedAt === null) {
      await db
        .update(entitlementUsages)
        .set({ returnedAt: options.nowIso, updatedAt: options.nowIso })
        .where(eq(entitlementUsages.id, usage.id))
      const entRows = await db
        .select()
        .from(entitlements)
        .where(eq(entitlements.id, usage.entitlementId))
        .limit(1)
      if (entRows[0] && entRows[0].usedCount > 0) {
        await db
          .update(entitlements)
          .set({ usedCount: entRows[0].usedCount - 1, updatedAt: options.nowIso })
          .where(eq(entitlements.id, entRows[0].id))
      }
    }
  }

  return true
}

export async function attendBookingRecord(
  db: AppDb,
  organizationId: string,
  booking: typeof bookings.$inferSelect,
  actorUserId: string,
  nowIso: string,
): Promise<boolean> {
  if (booking.attendedAt !== null) return false
  if (booking.confirmedAt === null || booking.cancelledAt !== null) {
    throw new ApiError(422, 'booking_not_allowed', 'Only a confirmed booking can be marked present.')
  }
  const occRows = await db
    .select()
    .from(occurrences)
    .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, booking.occurrenceId)))
    .limit(1)
  if (occRows[0]?.cancelledAt !== null) {
    throw new ApiError(422, 'booking_not_allowed', 'This time was cancelled.')
  }
  await db
    .update(bookings)
    .set({ attendedAt: nowIso, attendedByUserId: actorUserId, updatedAt: nowIso })
    .where(eq(bookings.id, booking.id))
  return true
}

export async function cancelOccurrenceRecord(
  db: AppDb,
  organizationId: string,
  occurrence: typeof occurrences.$inferSelect,
  actorUserId: string,
  reason: string,
  nowIso: string,
): Promise<boolean> {
  if (occurrence.cancelledAt !== null) return false
  const trimmed = reason.trim()
  if (!trimmed) {
    throw new ApiError(422, 'validation_failed', 'Occurrence is invalid.', { cancel_reason: ["can't be blank"] })
  }
  await db
    .update(occurrences)
    .set({ cancelledAt: nowIso, cancelReason: trimmed, updatedAt: nowIso })
    .where(eq(occurrences.id, occurrence.id))

  const liveBookings = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.organizationId, organizationId),
        eq(bookings.occurrenceId, occurrence.id),
        isNull(bookings.cancelledAt),
      ),
    )
    .orderBy(asc(bookings.id))

  for (const booking of liveBookings) {
    await cancelBookingRecord(db, organizationId, booking, {
      actorUserId,
      reason: `The time was cancelled: ${trimmed}`,
      nowIso,
      returnUse: true,
      byMember: false,
      force: true,
    })
  }
  return true
}

export async function loadMemberById(
  db: AppDb,
  organizationId: string,
  memberId: string,
): Promise<MemberRow> {
  const rows = await db
    .select()
    .from(members)
    .where(and(eq(members.organizationId, organizationId), eq(members.id, memberId)))
    .limit(1)
  const member = rows[0]
  if (!member) throw new ApiError(404, 'not_found', 'The record was not found.')
  return member
}
