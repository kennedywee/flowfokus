import type { Schemas } from '@flowfokus/api'
import { and, eq, gt, inArray, isNotNull, isNull } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Database, transact } from '../../db/client.ts'
import {
  automationRuns,
  automations,
  automationVersions,
  bookings,
  fulfillments,
  members,
  membershipPeriods,
  memberships,
  occurrences,
  saleLineItems,
} from '../../db/schema.ts'
import { enqueueJob } from '../../jobs/queue.ts'
import { recordEvents, type Save } from '../events/index.ts'
import type { Business } from './facts.ts'
import { type Graph, triggerNode } from './graph.ts'
import { addRuns, type Due, dropFinishedRuns } from './runs.ts'
import { addDays, birthdayIn, dayOf, isDaily, nextTime, timeOn } from './time.ts'

const MAX_STARTS_AT_ONCE = 50

type Trigger = Schemas['AutomationTrigger']
type TriggerOf<Type extends Trigger['type']> = Extract<Trigger, { type: Type }>

const loadEnabled = Effect.fnUntraced(function* (organizationId: string, only: { trigger: Trigger['type'] } | { id: string }) {
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select({
        id: automations.id,
        organizationId: automations.organizationId,
        name: automations.name,
        enabledAt: automations.enabledAt,
        versionId: automationVersions.id,
        publishedAt: automationVersions.publishedAt,
        graph: automationVersions.graph,
      })
      .from(automations)
      .innerJoin(
        automationVersions,
        and(
          eq(automationVersions.organizationId, organizationId),
          eq(automationVersions.automationId, automations.id),
          eq(automationVersions.status, 'live'),
        ),
      )
      .where(
        and(
          eq(automations.organizationId, organizationId),
          isNull(automations.appId),
          isNull(automations.archivedAt),
          isNotNull(automations.enabledAt),
          'id' in only ? eq(automations.id, only.id) : eq(automations.trigger, only.trigger),
        ),
      ),
  )
})

// WHY: A new member must stay when an automation cannot start, whatever the reason.
export const startForNewMember = Effect.fn('Automations.startForNewMember')(function* (
  organizationId: string,
  memberId: string,
  save: Save,
) {
  yield* recordEvents(organizationId, [{ type: 'member.created', subjectId: memberId, payload: {} }], save)
  const start = Effect.gen(function* () {
    const found = yield* loadEnabled(organizationId, { trigger: 'member.created' })
    if (found.length === 0) return
    yield* dropFinishedRuns(organizationId, save.nowIso)
    const due: Due = { memberId, subjectId: memberId, runKey: 'once', dueOn: null, facts: {} }
    for (const automation of found) yield* addRuns(automation, [due], save.nowIso)
  })
  yield* start.pipe(
    transact,
    Effect.catchCause((cause) => Effect.logError('The automations of a new member did not start.', cause)),
  )
})

interface Clock {
  nowIso: string
  timezone: string
  since: string
}

const isDue = (at: string, { nowIso, since }: Clock) => at <= nowIso && at >= since

const findBirthdays = Effect.fnUntraced(function* (organizationId: string, { time }: TriggerOf<'member.birthday'>, clock: Clock) {
  const today = dayOf(clock.nowIso, clock.timezone)
  if (!isDue(timeOn(today, time, clock.timezone), clock)) return []
  const year = today.slice(0, 4)
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ id: members.id, birthday: members.birthday })
      .from(members)
      .where(and(eq(members.organizationId, organizationId), isNotNull(members.birthday))),
  )
  return rows
    .filter(({ birthday }) => birthday !== null && birthdayIn(year, birthday) === today)
    .map(({ id }): Due => ({ memberId: id, subjectId: id, runKey: year, dueOn: today, facts: {} }))
})

const findEndings = Effect.fnUntraced(function* (
  organizationId: string,
  { days, time, product_ids: productIds }: TriggerOf<'membership.ending'>,
  clock: Clock,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({
        id: membershipPeriods.id,
        membershipId: membershipPeriods.membershipId,
        memberId: memberships.memberId,
        endsAt: membershipPeriods.endsAt,
        createdAt: membershipPeriods.createdAt,
        productId: saleLineItems.productId,
      })
      .from(membershipPeriods)
      .innerJoin(memberships, and(eq(memberships.organizationId, organizationId), eq(memberships.id, membershipPeriods.membershipId)))
      .innerJoin(fulfillments, and(eq(fulfillments.organizationId, organizationId), eq(fulfillments.id, membershipPeriods.fulfillmentId)))
      .innerJoin(saleLineItems, and(eq(saleLineItems.organizationId, organizationId), eq(saleLineItems.id, fulfillments.saleLineItemId)))
      .where(
        and(
          eq(membershipPeriods.organizationId, organizationId),
          isNull(membershipPeriods.revokedAt),
          gt(membershipPeriods.endsAt, clock.nowIso),
        ),
      ),
  )
  const last = new Map<string, (typeof rows)[number]>()
  for (const row of rows) if (row.endsAt > (last.get(row.membershipId)?.endsAt ?? '')) last.set(row.membershipId, row)
  return [...last.values()].flatMap(({ id, memberId, endsAt, createdAt, productId }): Due[] => {
    if (productIds && !productIds.includes(productId)) return []
    const dueOn = addDays(dayOf(endsAt, clock.timezone), -days)
    const at = timeOn(dueOn, time, clock.timezone)
    if (!isDue(at, clock) || createdAt > at) return []
    return [{ memberId, subjectId: id, runKey: 'once', dueOn, facts: { ends_at: endsAt } }]
  })
})

const findSessions = Effect.fnUntraced(function* (
  organizationId: string,
  { days, time, program_ids: programIds }: TriggerOf<'session.upcoming'>,
  clock: Clock,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({
        id: bookings.id,
        memberId: bookings.memberId,
        confirmedAt: bookings.confirmedAt,
        startsAt: occurrences.startsAt,
        programId: occurrences.programId,
      })
      .from(bookings)
      .innerJoin(occurrences, and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, bookings.occurrenceId)))
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          isNull(bookings.cancelledAt),
          isNotNull(bookings.confirmedAt),
          isNotNull(bookings.memberId),
          gt(occurrences.startsAt, clock.nowIso),
          programIds ? inArray(occurrences.programId, programIds) : undefined,
        ),
      ),
  )
  return rows.flatMap(({ id, memberId, confirmedAt, startsAt, programId }): Due[] => {
    const dueOn = addDays(dayOf(startsAt, clock.timezone), -days)
    const at = timeOn(dueOn, time, clock.timezone)
    if (memberId === null || confirmedAt === null || !isDue(at, clock) || confirmedAt > at) return []
    return [{ memberId, subjectId: id, runKey: 'once', dueOn, facts: { starts_at: startsAt, program_id: programId } }]
  })
})

const findDue = (organizationId: string, trigger: Trigger, clock: Clock) => {
  switch (trigger.type) {
    case 'member.birthday':
      return findBirthdays(organizationId, trigger, clock)
    case 'membership.ending':
      return findEndings(organizationId, trigger, clock)
    case 'session.upcoming':
      return findSessions(organizationId, trigger, clock)
    case 'member.created':
      return Effect.succeed([])
  }
}

const loadStarted = Effect.fnUntraced(function* (organizationId: string, automationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ subjectId: automationRuns.subjectId, runKey: automationRuns.runKey })
      .from(automationRuns)
      .where(and(eq(automationRuns.organizationId, organizationId), eq(automationRuns.automationId, automationId))),
  )
  return new Set(rows.map(({ subjectId, runKey }) => `${subjectId}/${runKey}`))
})

export const startDaily = Effect.fn('Automations.startDaily')(function* (
  business: Business,
  automationId: string,
  { now, enabled }: { now: DateTime.Utc; enabled: boolean },
) {
  const [automation] = yield* loadEnabled(business.id, { id: automationId })
  const trigger = automation && triggerNode(automation.graph as Graph)?.settings
  if (!automation || !trigger || !isDaily(trigger)) return
  const nowIso = DateTime.formatIso(now)
  let runAt = nextTime(nowIso, trigger.time, business.timezone)
  if (enabled) {
    yield* dropFinishedRuns(business.id, nowIso)
    const since = [automation.enabledAt ?? '', automation.publishedAt ?? ''].sort().at(-1) ?? ''
    const due = yield* findDue(business.id, trigger, { nowIso, timezone: business.timezone, since })
    const started = yield* loadStarted(business.id, automation.id)
    const waiting = due.filter(({ subjectId, runKey }) => !started.has(`${subjectId}/${runKey}`))
    yield* addRuns(automation, waiting.slice(0, MAX_STARTS_AT_ONCE), nowIso)
    if (waiting.length > MAX_STARTS_AT_ONCE) runAt = nowIso
  }
  yield* enqueueJob(business.id, { kind: 'start_automation', subjectId: automationId, runAt }, nowIso)
})
