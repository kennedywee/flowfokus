import type { Schemas } from '@flowfokus/api'
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import {
  type BookingRow,
  type EntitlementRow,
  entitlements,
  entitlementUsages,
  locations,
  members,
  occurrences,
  programs,
} from '../../db/schema.ts'

export function serializeEntitlement(
  row: EntitlementRow,
  nowIso: string,
): Schemas['Entitlement'] {
  const remaining = row.usageLimit === null ? null : row.usageLimit - row.usedCount
  const active = row.startsAt <= nowIso && nowIso < row.endsAt
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    starts_at: row.startsAt,
    ends_at: row.endsAt,
    location_id: row.locationId,
    usage_limit: row.usageLimit,
    used_count: row.usedCount,
    remaining,
    active,
    program_ids: row.programIds,
    program_kind: row.programKind,
    occurrence_id: row.occurrenceId,
  }
}

function bookingStatus(
  booking: BookingRow,
  nowIso: string,
): Schemas['BookingStatus'] {
  if (booking.cancelledAt !== null) return 'cancelled'
  if (booking.attendedAt !== null) return 'attended'
  if (booking.confirmedAt !== null) return 'confirmed'
  if (booking.heldUntil !== null && booking.heldUntil > nowIso) return 'held'
  return 'expired'
}

export const serializeBookings = Effect.fn('Serializers.serializeBookings')(function* (
  organizationId: string,
  bookingRows: BookingRow[],
  nowIso: string,
) {
  if (bookingRows.length === 0) {
    return { staff: [] as Schemas['Booking'][], member: [] as Schemas['MemberBooking'][] }
  }

  const database = yield* Database
  const [orgMembers, orgOccurrences, orgPrograms, orgLocations, orgEntitlements, orgUsages] = yield* Effect.all(
    [
      database.query((db) => db.select().from(members).where(eq(members.organizationId, organizationId))),
      database.query((db) => db.select().from(occurrences).where(eq(occurrences.organizationId, organizationId))),
      database.query((db) => db.select().from(programs).where(eq(programs.organizationId, organizationId))),
      database.query((db) => db.select().from(locations).where(eq(locations.organizationId, organizationId))),
      database.query((db) => db.select().from(entitlements).where(eq(entitlements.organizationId, organizationId))),
      database.query((db) =>
        db.select().from(entitlementUsages).where(eq(entitlementUsages.organizationId, organizationId)),
      ),
    ],
    { concurrency: 'unbounded' },
  )

  const memberMap = new Map(orgMembers.map((m) => [m.id, m]))
  const occMap = new Map(orgOccurrences.map((o) => [o.id, o]))
  const progMap = new Map(orgPrograms.map((p) => [p.id, p]))
  const locMap = new Map(orgLocations.map((l) => [l.id, l]))
  const entMap = new Map(orgEntitlements.map((e) => [e.id, e]))
  const usageByBooking = new Map(
    orgUsages.filter((u) => u.bookingId !== null).map((u) => [u.bookingId as string, u]),
  )

  const staffList: Schemas['Booking'][] = []
  const memberList: Schemas['MemberBooking'][] = []

  for (const row of bookingRows) {
    const occ = occMap.get(row.occurrenceId)
    const prog = occ ? progMap.get(occ.programId) : undefined
    const loc = prog ? locMap.get(prog.locationId) : undefined
    const member = row.memberId ? memberMap.get(row.memberId) : undefined
    const holder = memberMap.get(row.holderMemberId)
    const ent = row.entitlementId ? entMap.get(row.entitlementId) : undefined
    const usage = usageByBooking.get(row.id)
    const status = bookingStatus(row, nowIso)
    const source: Schemas['Booking']['source'] =
      row.saleId !== null || row.checkoutId !== null ? 'ticket' : 'entitlement'
    const attendeeName = member?.name ?? row.guestName ?? ''
    const useReturned = usage?.returnedAt !== null && usage?.returnedAt !== undefined

    const baseProgram = {
      id: prog?.id ?? '',
      name: prog?.name ?? '',
      kind: prog?.kind ?? 'group_class',
    }
    const baseEntitlement = ent ? { id: ent.id, name: ent.name } : null

    staffList.push({
      id: row.id,
      status,
      member: member ? { id: member.id, name: member.name, email: member.email } : null,
      guest_name: row.guestName,
      guest_email: row.guestEmail,
      attendee_name: attendeeName,
      holder: holder
        ? { id: holder.id, name: holder.name, email: holder.email }
        : { id: row.holderMemberId, name: '', email: '' },
      checkout_id: row.checkoutId,
      occurrence_id: row.occurrenceId,
      program: baseProgram,
      starts_at: occ?.startsAt ?? '',
      ends_at: occ?.endsAt ?? '',
      entitlement: baseEntitlement,
      source,
      sale_id: row.saleId,
      held_until: row.heldUntil,
      confirmed_at: row.confirmedAt,
      cancelled_at: row.cancelledAt,
      cancel_reason: row.cancelReason,
      attended_at: row.attendedAt,
      use_returned: useReturned,
    })

    const started = (occ?.startsAt ?? '') <= nowIso
    memberList.push({
      id: row.id,
      status,
      guest_name: row.guestName,
      attendee_name: attendeeName,
      checkout_id: row.checkoutId,
      occurrence_id: row.occurrenceId,
      program: baseProgram,
      starts_at: occ?.startsAt ?? '',
      ends_at: occ?.endsAt ?? '',
      entitlement: baseEntitlement,
      source,
      sale_id: row.saleId,
      held_until: row.heldUntil,
      confirmed_at: row.confirmedAt,
      cancelled_at: row.cancelledAt,
      cancel_reason: row.cancelReason,
      attended_at: row.attendedAt,
      use_returned: useReturned,
      location_name: loc?.name ?? '',
      for_someone_else: row.memberId !== row.holderMemberId,
      cancellable:
        row.confirmedAt !== null &&
        row.cancelledAt === null &&
        row.attendedAt === null &&
        row.saleId === null &&
        !started,
    })
  }

  return { staff: staffList, member: memberList }
})
