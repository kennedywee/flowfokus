import type { Schemas } from '@flowfokus/api'
import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm'
import { Cause, DateTime, Effect, Option } from 'effect'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { dayInTimeZone } from '../../../http/time.ts'
import { Database, transact } from '../../db/client.ts'
import {
  bookings,
  members,
  metaobjectLinks,
  metaobjectEntries,
  type MetaobjectDefinitionRow,
  occurrences,
  programs,
  saleLineItems,
  sales,
  type StoredAutomation,
} from '../../db/schema.ts'
import { recordBookingEvents, recordSaleEvent, type Save } from '../events/index.ts'
import { dropOldRuns, explain, recordRun, scheduleAutomations, SHOWN_RUNS, tryAction } from './automations.ts'
import { loadObjects } from './definitions.ts'
import { insertEntry } from './insert.ts'
import { type LiveAutomation, loadLiveAutomations } from './live-automations.ts'
import { isEventStart } from './logic.ts'
import { loadLiveRows } from './rows.ts'
import type { Moment } from './step.ts'

const MAX_IDS_PER_QUERY = 90
const MAX_CHANGED_ENTRIES = 50
const UNEXPECTED = 'Something went wrong, so nothing changed.'

type Fact = Schemas['AppFactFill']['from']
type Business = Pick<OrganizationRow, 'id' | 'timezone'>
export type CoreEvent = { kind: 'booking.confirmed' | 'booking.cancelled'; bookingIds: readonly string[] } | { kind: 'sale.paid'; saleId: string }

interface Happened {
  kind: CoreEvent['kind']
  subjectId: string
  bookingId: string | null
  memberId: string
  about: readonly string[]
  facts: Partial<Record<Fact, string>>
}

const loadBooked = Effect.fnUntraced(function* (
  { id: organizationId, timezone }: Business,
  { kind, bookingIds }: Extract<CoreEvent, { bookingIds: readonly string[] }>,
) {
  const database = yield* Database
  const happened: Happened[] = []
  for (let start = 0; start < bookingIds.length; start += MAX_IDS_PER_QUERY) {
    const ids = bookingIds.slice(start, start + MAX_IDS_PER_QUERY)
    const rows = yield* database.query((db) =>
      db
        .select({
          bookingId: bookings.id,
          memberId: members.id,
          memberName: members.name,
          programId: programs.id,
          programName: programs.name,
          startsAt: occurrences.startsAt,
        })
        .from(bookings)
        .innerJoin(members, and(eq(members.organizationId, organizationId), eq(members.id, bookings.memberId)))
        .innerJoin(occurrences, and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, bookings.occurrenceId)))
        .innerJoin(programs, and(eq(programs.organizationId, organizationId), eq(programs.id, occurrences.programId)))
        .where(and(eq(bookings.organizationId, organizationId), inArray(bookings.id, ids))),
    )
    for (const { bookingId, memberId, memberName, programId, programName, startsAt } of rows) {
      const facts = {
        member: memberId,
        program: programId,
        member_name: memberName,
        program_name: programName,
        session_date: dayInTimeZone(DateTime.makeUnsafe(startsAt), timezone),
      }
      happened.push({ kind, subjectId: bookingId, bookingId, memberId, about: [programId], facts })
    }
  }
  return happened
})

const loadPaid = Effect.fnUntraced(function* ({ id: organizationId }: Business, saleId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ memberId: members.id, memberName: members.name, productId: saleLineItems.productId })
      .from(sales)
      .innerJoin(members, and(eq(members.organizationId, organizationId), eq(members.id, sales.memberId)))
      .innerJoin(saleLineItems, and(eq(saleLineItems.organizationId, organizationId), eq(saleLineItems.saleId, sales.id)))
      .where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId))),
  )
  return rows.slice(0, 1).map(({ memberId, memberName }): Happened => ({
    kind: 'sale.paid',
    subjectId: saleId,
    bookingId: null,
    memberId,
    about: rows.map(({ productId }) => productId),
    facts: { member: memberId, sale: saleId, member_name: memberName },
  }))
})

const isFirstBooking = Effect.fnUntraced(function* (
  organizationId: string,
  { memberId, bookingId }: Happened,
  programIds: readonly string[] | undefined,
) {
  const database = yield* Database
  const others = yield* database.query((db) =>
    db
      .select({ id: bookings.id })
      .from(bookings)
      .innerJoin(occurrences, and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, bookings.occurrenceId)))
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          eq(bookings.memberId, memberId),
          isNotNull(bookings.confirmedAt),
          ne(bookings.id, bookingId ?? ''),
          programIds ? inArray(occurrences.programId, [...programIds]) : undefined,
        ),
      )
      .limit(1),
  )
  return others.length === 0
})

const isStarted = Effect.fnUntraced(function* (organizationId: string, { start }: StoredAutomation, happened: Happened) {
  if (start.kind !== happened.kind || !isEventStart(start)) return false
  const chosen = start.kind === 'sale.paid' ? start.products : start.programs
  if (chosen && !happened.about.some((id) => chosen.includes(id))) return false
  return start.kind === 'booking.confirmed' && start.first ? yield* isFirstBooking(organizationId, happened, start.programs) : true
})

const loadOtherBookings = Effect.fnUntraced(function* ({ id, organizationId }: MetaobjectDefinitionRow, bookingId: string) {
  const database = yield* Database
  const links = yield* database.query((db) =>
    db
      .select({ entryId: metaobjectLinks.entryId })
      .from(metaobjectLinks)
      .innerJoin(metaobjectEntries, and(eq(metaobjectEntries.organizationId, organizationId), eq(metaobjectEntries.id, metaobjectLinks.entryId)))
      .where(
        and(
          eq(metaobjectLinks.organizationId, organizationId),
          eq(metaobjectLinks.targetType, 'booking'),
          ne(metaobjectLinks.targetId, bookingId),
          eq(metaobjectEntries.definitionId, id),
        ),
      ),
  )
  return new Set(links.map(({ entryId }) => entryId))
})

const changeEntries = Effect.fnUntraced(function* (
  definition: MetaobjectDefinitionRow,
  found: LiveAutomation,
  { memberId, bookingId, facts }: Happened,
  moment: Moment,
) {
  const { automation } = found
  const target = definition.fields.find(({ id }) => id === automation.match)?.reference_target
  const wanted = target && target !== 'price' ? facts[target] : undefined
  if (!automation.match || !wanted) return
  const field = automation.match
  const elsewhere = bookingId ? yield* loadOtherBookings(definition, bookingId) : new Set<string>()
  const rows = (yield* loadLiveRows(definition)).filter(({ id, values }) => values[field] === wanted && !elsewhere.has(id))
  let changed = 0
  let failed = 0
  for (const row of rows) {
    const outcome = yield* tryAction(definition, automation, row, moment)
    if (outcome.row === row && !outcome.error) continue
    if (outcome.error) failed += 1
    else changed += 1
    if (changed > MAX_CHANGED_ENTRIES) {
      return yield* apiError(422, 'validation_failed', `It can change at most ${MAX_CHANGED_ENTRIES} entries at once, so nothing changed.`)
    }
    if (outcome.error && failed > SHOWN_RUNS) continue
    yield* recordRun(definition, found, { subjectId: row.id, memberId, ...outcome }, { dueOn: null, nowIso: moment.nowIso })
  }
  if (changed + failed > 0) yield* dropOldRuns(definition, moment.nowIso)
})

const addEntry = Effect.fnUntraced(function* (
  object: { definition: MetaobjectDefinitionRow; entries: number },
  found: LiveAutomation,
  { subjectId, memberId, bookingId, facts }: Happened,
  { nowIso, today }: Moment,
) {
  const { definition } = object
  const { automation } = found
  const dates = new Set(definition.fields.flatMap(({ id, kind }) => (kind === 'date' ? [id] : [])))
  const values = Object.fromEntries(
    (automation.adds ?? []).map((fill) => {
      if ('from' in fill) return [fill.field, facts[fill.from]]
      return [fill.field, dates.has(fill.field) ? today : fill.value]
    }),
  )
  const save = { nowIso, actor: { type: 'automation', id: automation.id }, recordedByUserId: null } as const
  const row = yield* insertEntry(object, { values }, save)
  if (bookingId) {
    const link = { id: crypto.randomUUID(), organizationId: definition.organizationId, entryId: row.id, createdAt: nowIso }
    const database = yield* Database
    yield* database.query((db) => db.insert(metaobjectLinks).values({ ...link, targetType: 'booking', targetId: bookingId }))
  }
  yield* dropOldRuns(definition, nowIso)
  yield* recordRun(definition, found, { subjectId, memberId, row, error: null }, { dueOn: null, nowIso })
})

const runEach = Effect.fnUntraced(function* (business: Business, event: CoreEvent, moment: Moment) {
  const live = yield* loadLiveAutomations(business.id)
  const objects = (yield* loadObjects(business.id)).filter(({ definition }) =>
    live.get(definition.id)?.some(({ automation }) => automation.start.kind === event.kind),
  )
  if (objects.length === 0) return
  const all = event.kind === 'sale.paid' ? yield* loadPaid(business, event.saleId) : yield* loadBooked(business, event)
  for (const { definition, entries } of objects) {
    const own = live.get(definition.id) ?? []
    let added = 0
    for (const happened of all) {
      for (const found of own) {
        const { automation } = found
        if (!(yield* isStarted(business.id, automation, happened))) continue
        const run = automation.adds
          ? addEntry({ definition, entries: entries + added }, found, happened, moment).pipe(Effect.as(1))
          : changeEntries(definition, found, happened, moment).pipe(Effect.as(0))
        added += yield* run.pipe(
          transact,
          Effect.catchCause((cause) =>
            Effect.gen(function* () {
              const failure = Option.getOrNull(Cause.findErrorOption(cause))
              const known = failure?._tag === 'ApiError' ? explain(definition, failure) : null
              if (known === null) yield* Effect.logError('An automation failed.', cause)
              const { subjectId, memberId } = happened
              yield* recordRun(definition, found, { subjectId, memberId, row: null, error: known ?? UNEXPECTED }, { dueOn: null, nowIso: moment.nowIso })
              yield* dropOldRuns(definition, moment.nowIso)
              return 0
            }),
          ),
        )
      }
    }
    yield* scheduleAutomations(definition, own.map(({ automation }) => automation), moment.nowIso)
  }
})

// WHY: A booking or a payment must stay when an automation fails, whatever the reason.
export const runEventAutomations = Effect.fn('Objects.runEventAutomations')(function* (
  business: Business,
  event: CoreEvent,
  nowIso: string,
) {
  const today = dayInTimeZone(DateTime.makeUnsafe(nowIso), business.timezone)
  yield* runEach(business, event, { nowIso, today }).pipe(
    transact,
    Effect.catchCause((cause) => Effect.logError('The automations of an event failed.', cause)),
  )
})

export const reportEvent = Effect.fn('Objects.reportEvent')(function* (business: Business, event: CoreEvent, save: Save) {
  if (event.kind === 'sale.paid') yield* recordSaleEvent(business.id, event.kind, event.saleId, save)
  else yield* recordBookingEvents(business.id, event.kind, event.bookingIds, save)
  yield* runEventAutomations(business, event, save.nowIso)
})
