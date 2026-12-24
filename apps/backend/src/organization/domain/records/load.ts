import type { Schemas } from '@flowfokus/api'
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { dayRangeInTimeZone } from '../../../http/time.ts'
import { Database } from '../../db/client.ts'
import {
  bookings,
  fulfillments,
  locations,
  members,
  metaobjectDefinitions,
  metaobjectEntries,
  occurrences,
  programs,
  saleLineItems,
  sales,
  type StoredField,
  type StoredValues,
} from '../../db/schema.ts'
import { loadReservedSpots } from '../availability/reserved.ts'
import { loadReferenceNames, serializeReferences } from '../objects/references.ts'
import { nameOf, readableTargets } from '../objects/rows.ts'
import { fillingBookingCondition } from '../queries.ts'
import { PROGRAM_KIND_NAME, type RecordKind, type RecordName } from './fields.ts'
import { loadMembers } from './members.ts'
import { amounts, dayOf, MAX_ROWS, only, type RecordFilter, type RecordReader, type Row, timeOf } from './reader.ts'

type Entry = Schemas['ObjectEntry']

const loadPrograms = Effect.fnUntraced(function* ({ organization }: RecordReader, { ids }: RecordFilter) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ program: programs, location: locations.name })
      .from(programs)
      .innerJoin(locations, and(eq(locations.id, programs.locationId), eq(locations.organizationId, organization.id)))
      .where(and(eq(programs.organizationId, organization.id), ids && inArray(programs.id, [...ids])))
      .orderBy(asc(sql`lower(${programs.name})`), asc(programs.id))
      .limit(MAX_ROWS),
  )
  return rows.map(
    ({ program, location }): Row => ({
      id: program.id,
      at: program.createdAt,
      values: only({
        name: program.name,
        kind: PROGRAM_KIND_NAME[program.kind],
        location,
        capacity: program.capacity,
        minutes: program.durationMinutes,
        published: program.published,
      }),
    }),
  )
})

const startOfToday = ({ organization, nowIso }: RecordReader) =>
  DateTime.formatIso(dayRangeInTimeZone(DateTime.makeUnsafe(nowIso), organization.timezone, 1).from)

const loadSessions = Effect.fnUntraced(function* (reader: RecordReader, { ids }: RecordFilter) {
  const organizationId = reader.organization.id
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ session: occurrences, program: programs.name, location: locations.name })
      .from(occurrences)
      .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organizationId)))
      .innerJoin(locations, and(eq(locations.id, programs.locationId), eq(locations.organizationId, organizationId)))
      .where(
        and(
          eq(occurrences.organizationId, organizationId),
          isNull(occurrences.cancelledAt),
          ids ? inArray(occurrences.id, [...ids]) : gte(occurrences.startsAt, startOfToday(reader)),
        ),
      )
      .orderBy(asc(occurrences.startsAt), asc(occurrences.id))
      .limit(MAX_ROWS),
  )
  const filled = yield* database.query((db) =>
    db
      .select({ id: bookings.occurrenceId, taken: sql<number>`count(*)` })
      .from(bookings)
      .innerJoin(occurrences, and(eq(occurrences.id, bookings.occurrenceId), eq(occurrences.organizationId, organizationId)))
      .where(and(fillingBookingCondition(organizationId, reader.nowIso), gte(occurrences.startsAt, startOfToday(reader))))
      .groupBy(bookings.occurrenceId),
  )
  const taken = new Map(filled.map(({ id, taken: count }) => [id, count]))
  const reserved = yield* loadReservedSpots(organizationId)
  return rows.map(({ session, program, location }): Row => {
    const booked = (taken.get(session.id) ?? 0) + (reserved.get(session.id) ?? 0)
    return {
      id: session.id,
      at: session.createdAt,
      values: only({
        name: program,
        program: session.programId,
        date: dayOf(session.startsAt, reader),
        time: timeOf(session.startsAt, reader),
        ends: timeOf(session.endsAt, reader),
        location,
        capacity: session.capacity,
        booked,
        free: Math.max(session.capacity - booked, 0),
      }),
    }
  })
})

const loadBookings = Effect.fnUntraced(function* (reader: RecordReader, { memberId, past }: RecordFilter) {
  const organizationId = reader.organization.id
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ booking: bookings, startsAt: occurrences.startsAt, programId: occurrences.programId, member: members.name })
      .from(bookings)
      .innerJoin(occurrences, and(eq(occurrences.id, bookings.occurrenceId), eq(occurrences.organizationId, organizationId)))
      .leftJoin(members, and(eq(members.id, bookings.memberId), eq(members.organizationId, organizationId)))
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          isNull(bookings.cancelledAt),
          isNotNull(bookings.confirmedAt),
          past ? undefined : gte(occurrences.startsAt, startOfToday(reader)),
          memberId === undefined ? undefined : eq(bookings.memberId, memberId),
        ),
      )
      .orderBy(asc(occurrences.startsAt), asc(bookings.createdAt), asc(bookings.id))
      .limit(MAX_ROWS),
  )
  return rows.map(
    ({ booking, startsAt, programId, member }): Row => ({
      id: booking.id,
      at: booking.createdAt,
      values: only({
        name: member ?? booking.guestName ?? 'Guest',
        member: booking.memberId,
        program: programId,
        session: booking.occurrenceId,
        date: dayOf(startsAt, reader),
        time: timeOf(startsAt, reader),
        status: booking.attendedAt === null ? 'Booked' : 'Here',
      }),
    }),
  )
})

const loadSaleRows = Effect.fnUntraced(function* (reader: RecordReader, { ids, memberId }: RecordFilter) {
  const organizationId = reader.organization.id
  const amount = amounts(reader.organization.currency)
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({
        sale: sales,
        products: sql<string>`group_concat(${saleLineItems.productName}, ', ')`,
        open: sql<number>`sum(${fulfillments.id} is null or ${fulfillments.revokedAt} is not null)`,
      })
      .from(sales)
      .innerJoin(saleLineItems, and(eq(saleLineItems.saleId, sales.id), eq(saleLineItems.organizationId, organizationId)))
      .leftJoin(fulfillments, and(eq(fulfillments.saleLineItemId, saleLineItems.id), eq(fulfillments.organizationId, organizationId)))
      .where(
        and(
          eq(sales.organizationId, organizationId),
          ids && inArray(sales.id, [...ids]),
          memberId === undefined ? undefined : eq(sales.memberId, memberId),
        ),
      )
      .groupBy(sales.id)
      .orderBy(desc(sales.purchasedAt), desc(sales.id))
      .limit(MAX_ROWS),
  )
  return rows.map(({ sale, products, open }): Row => {
    const owes = sale.voidedAt === null ? sale.totalMinor - sale.paidMinor : 0
    return {
      id: sale.id,
      at: sale.createdAt,
      values: only({
        number: sale.number,
        member: sale.memberId,
        product: products,
        total: amount(sale.totalMinor),
        owes: amount(owes),
        status: sale.voidedAt !== null ? 'Void' : owes === 0 ? 'Paid' : sale.paidMinor > 0 ? 'Partly paid' : 'Unpaid',
        delivered: open === 0,
        sold_on: dayOf(sale.purchasedAt, reader),
      }),
    }
  })
})

const loadRows = (reader: RecordReader, record: RecordName, filter: RecordFilter) => {
  switch (record) {
    case 'member':
      return loadMembers(reader, filter)
    case 'program':
      return loadPrograms(reader, filter)
    case 'session':
      return loadSessions(reader, filter)
    case 'booking':
      return loadBookings(reader, filter)
    case 'sale':
      return loadSaleRows(reader, filter)
  }
}

const loadOwnFields = Effect.fnUntraced(function* (organizationId: string, record: RecordName) {
  const database = yield* Database
  const [definition] = yield* database.query((db) =>
    db
      .select()
      .from(metaobjectDefinitions)
      .where(
        and(
          eq(metaobjectDefinitions.organizationId, organizationId),
          eq(metaobjectDefinitions.kind, 'custom_fields'),
          eq(metaobjectDefinitions.type, `$${record}`),
        ),
      )
      .limit(1),
  )
  if (!definition || definition.fields.length === 0) return { fields: [], values: new Map<string, StoredValues>() }
  const rows = yield* database.query((db) =>
    db
      .select({ id: metaobjectEntries.handle, values: metaobjectEntries.values })
      .from(metaobjectEntries)
      .where(and(eq(metaobjectEntries.organizationId, organizationId), eq(metaobjectEntries.definitionId, definition.id))),
  )
  const known = new Set(definition.fields.map(({ id }) => id))
  const pick = (values: StoredValues) => Object.fromEntries(Object.entries(values).filter(([id]) => known.has(id)))
  return { fields: definition.fields, values: new Map(rows.map(({ id, values }) => [id ?? '', pick(values)])) }
})

interface LoadedRecords {
  fields: StoredField[]
  entries: Entry[]
}

export const loadRecords = Effect.fn('Records.loadRecords')(function* (
  reader: RecordReader,
  { record, fields: builtIn }: RecordKind,
  filter: RecordFilter = {},
) {
  const rows = yield* loadRows(reader, record, filter)
  const own = yield* loadOwnFields(reader.organization.id, record)
  const fields = [...builtIn, ...own.fields]
  const all = rows.map((row) => ({ ...row, values: { ...own.values.get(row.id), ...row.values } }))
  const names = yield* loadReferenceNames(reader.organization.id, fields, all)
  const readable = readableTargets(reader.permissions)
  const entries = all.map(
    ({ id, at, values }): Entry => ({
      id,
      object_id: id,
      handle: id,
      display_name: nameOf({ fields }, values, id),
      values,
      references: serializeReferences(fields, values, names, readable),
      available_actions: [],
      created_at: at,
      updated_at: at,
      archived_at: null,
    }),
  )
  return { fields, entries } satisfies LoadedRecords
})
