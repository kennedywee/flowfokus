import { and, asc, eq, gt, inArray, isNull, lt } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { hostHours, hostTimeOff, occurrences, programHosts, type ProgramRow, programs } from '../../db/schema.ts'
import { openStarts, type Period, workingPeriods, withoutPeriods } from './periods.ts'

const MINUTE_MS = 60_000
const SHORTEST_FREE_MINUTES = 5

export interface Days {
  from: DateTime.Utc
  days: number
}

const iso = (ms: number) => new Date(ms).toISOString()
const periodOf = (row: { startsAt: string; endsAt: string }): Period => ({
  start: Date.parse(row.startsAt),
  end: Date.parse(row.endsAt),
})

const loadTaken = Effect.fnUntraced(function* (organizationId: string, { start, end }: Period) {
  const database = yield* Database
  const during = <Table extends typeof occurrences | typeof hostTimeOff>(table: Table) =>
    and(eq(table.organizationId, organizationId), lt(table.startsAt, iso(end)), gt(table.endsAt, iso(start)))
  const [sessions, leaders, off] = yield* Effect.all([
    database.query((db) =>
      db
        .select()
        .from(occurrences)
        .where(and(during(occurrences), isNull(occurrences.cancelledAt))),
    ),
    database.query((db) => db.select().from(programHosts).where(eq(programHosts.organizationId, organizationId))),
    database.query((db) => db.select().from(hostTimeOff).where(during(hostTimeOff))),
  ])
  const taken = new Map<string, Period[]>()
  const take = (hostId: string, period: Period) => taken.set(hostId, [...(taken.get(hostId) ?? []), period])
  for (const session of sessions) {
    const hostIds = session.hostId
      ? [session.hostId]
      : leaders.filter(({ programId }) => programId === session.programId).map((host) => host.organizationMembershipId)
    for (const hostId of hostIds) take(hostId, periodOf(session))
  }
  for (const row of off) take(row.hostId, periodOf(row))
  return taken
})

const loadWorking = Effect.fnUntraced(function* (
  { id: organizationId, timezone }: { id: string; timezone: string },
  hostIds: readonly string[],
  { from, days }: Days,
) {
  const database = yield* Database
  const hours = yield* database.query((db) =>
    db
      .select()
      .from(hostHours)
      .where(and(eq(hostHours.organizationId, organizationId), inArray(hostHours.hostId, [...hostIds])))
      .orderBy(asc(hostHours.weekday), asc(hostHours.startsAt)),
  )
  const working = workingPeriods(hours, from, days, timezone)
  if (working.length === 0) return { working, taken: new Map<string, Period[]>() }
  const taken = yield* loadTaken(organizationId, {
    start: Math.min(...working.map(({ start }) => start)),
    end: Math.max(...working.map(({ end }) => end)),
  })
  return { working, taken }
})

export const loadOpenTimes = Effect.fn('Availability.loadOpenTimes')(function* (
  organization: { id: string; timezone: string },
  program: ProgramRow,
  hostIds: readonly string[],
  days: Days,
  now: DateTime.Utc,
) {
  const { working, taken } = yield* loadWorking(organization, hostIds, days)
  return working
    .filter(({ hours }) => hours.locationId === program.locationId)
    .flatMap(({ hours: { hostId }, start, end }) =>
      openStarts({ start, end }, program.durationMinutes, taken.get(hostId) ?? [], DateTime.toEpochMillis(now)).map(
        (open) => ({ hostId, startsAt: iso(open), endsAt: iso(open + program.durationMinutes * MINUTE_MS) }),
      ),
    )
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.hostId.localeCompare(b.hostId))
})

export const loadFreeTimes = Effect.fn('Availability.loadFreeTimes')(function* (
  organization: { id: string; timezone: string },
  activeIds: readonly string[],
  days: Days,
  now: DateTime.Utc,
) {
  const database = yield* Database
  const leads = yield* database.query((db) =>
    db
      .select({ hostId: programHosts.organizationMembershipId, locationId: programs.locationId })
      .from(programHosts)
      .innerJoin(programs, and(eq(programs.id, programHosts.programId), eq(programs.organizationId, organization.id)))
      .where(and(eq(programHosts.organizationId, organization.id), eq(programs.kind, 'appointment'))),
  )
  const { working, taken } = yield* loadWorking(organization, activeIds, days)
  const nowMs = DateTime.toEpochMillis(now)
  return working
    .filter(({ hours }) => leads.some((lead) => lead.hostId === hours.hostId && lead.locationId === hours.locationId))
    .flatMap(({ hours: { hostId, locationId }, start, end }) =>
      withoutPeriods({ start, end }, [...(taken.get(hostId) ?? []), { start: 0, end: nowMs }])
        .filter((free) => free.end - free.start >= SHORTEST_FREE_MINUTES * MINUTE_MS)
        .map((free) => ({ hostId, locationId, startsAt: iso(free.start), endsAt: iso(free.end) })),
    )
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.hostId.localeCompare(b.hostId))
})

export const loadHostHours = Effect.fn('Availability.loadHostHours')(function* (organizationId: string, nowIso: string) {
  const database = yield* Database
  const [hours, timeOff] = yield* Effect.all([
    database.query((db) =>
      db
        .select()
        .from(hostHours)
        .where(eq(hostHours.organizationId, organizationId))
        .orderBy(asc(hostHours.weekday), asc(hostHours.startsAt)),
    ),
    database.query((db) =>
      db
        .select()
        .from(hostTimeOff)
        .where(and(eq(hostTimeOff.organizationId, organizationId), gt(hostTimeOff.endsAt, nowIso)))
        .orderBy(asc(hostTimeOff.startsAt)),
    ),
  ])
  return { hours, timeOff }
})
