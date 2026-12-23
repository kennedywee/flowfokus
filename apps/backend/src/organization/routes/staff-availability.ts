import type { Schemas } from '@flowfokus/api'
import { DateTime, Effect } from 'effect'
import { type Context, Hono } from 'hono'
import { loadActiveStaff } from '../../directory/staff.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { dayInTimeZone } from '../../http/time.ts'
import { requirePermission } from '../auth.ts'
import {
  addTimeOff,
  findOpenTime,
  loadFreeTimes,
  loadHostHours,
  loadOpenTimes,
  loadAppointmentHosts,
  readDay,
  readOpenTime,
  removeTimeOff,
  saveHostHours,
} from '../domain/availability/index.ts'
import { getMemberRightsForOccurrence, loadMemberById, loadTicketPricesForProgram } from '../domain/bookings/index.ts'
import { requireProgramById } from '../domain/queries.ts'
import { type AppContext, effectHandler } from '../runtime.ts'

const DEFAULT_DAYS = 7
const MAX_DAYS = 31

export const staffAvailabilityRoutes = new Hono<AppContext>()

const readDays = Effect.fnUntraced(function* (c: Context<AppContext>, now: DateTime.Utc) {
  const from = readDay(c.req.query('from') || dayInTimeZone(now, c.env.caller.organization.timezone))
  if (!from) return yield* apiError(400, 'bad_request', 'from must be YYYY-MM-DD')
  const text = c.req.query('days') || String(DEFAULT_DAYS)
  const days = /^\d{1,3}$/.test(text) ? Number(text) : 0
  if (days < 1 || days > MAX_DAYS) return yield* apiError(400, 'bad_request', `days must be between 1 and ${MAX_DAYS}`)
  return { from, days }
})

const requireHost = Effect.fnUntraced(function* (organizationId: string, hostId: string) {
  const host = (yield* loadActiveStaff(organizationId)).find(({ id }) => id === hostId)
  return host ?? (yield* apiError(404, 'not_found', 'The record was not found.'))
})

const loadAvailability = Effect.fnUntraced(function* (organizationId: string) {
  const nowIso = DateTime.formatIso(yield* DateTime.now)
  const staff = yield* loadActiveStaff(organizationId)
  const { hours, timeOff } = yield* loadHostHours(organizationId, nowIso)
  return staff.map(
    (host): Schemas['HostAvailability'] => ({
      ...host,
      hours: hours
        .filter(({ hostId }) => hostId === host.id)
        .map((row) => ({
          location_id: row.locationId,
          weekday: row.weekday,
          starts_at: row.startsAt,
          ends_at: row.endsAt,
        })),
      time_off: timeOff
        .filter(({ hostId }) => hostId === host.id)
        .map((row) => ({ id: row.id, starts_at: row.startsAt, ends_at: row.endsAt })),
    }),
  )
})

const loadOneHost = Effect.fnUntraced(function* (organizationId: string, hostId: string) {
  return (yield* loadAvailability(organizationId)).find(({ id }) => id === hostId)
})

staffAvailabilityRoutes.get(
  '/availability',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      return c.json({ data: yield* loadAvailability(c.env.caller.organization.id) })
    }),
  ),
)

staffAvailabilityRoutes.put(
  '/hosts/:id/hours',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const { id } = yield* requireHost(organization.id, c.req.param('id'))
      const body = yield* readJsonObject(c)
      yield* saveHostHours(organization.id, id, body.hours, DateTime.formatIso(yield* DateTime.now))
      return c.json({ data: yield* loadOneHost(organization.id, id) })
    }),
  ),
)

staffAvailabilityRoutes.post(
  '/hosts/:id/time_off',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const { id } = yield* requireHost(organization.id, c.req.param('id'))
      const body = yield* readJsonObject(c)
      yield* addTimeOff(organization, id, body, DateTime.formatIso(yield* DateTime.now))
      return c.json({ data: yield* loadOneHost(organization.id, id) }, 201)
    }),
  ),
)

staffAvailabilityRoutes.delete(
  '/hosts/:id/time_off/:time_off_id',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const { id } = yield* requireHost(organization.id, c.req.param('id'))
      yield* removeTimeOff(organization.id, id, c.req.param('time_off_id'))
      return c.json({ data: yield* loadOneHost(organization.id, id) })
    }),
  ),
)

staffAvailabilityRoutes.get(
  '/free_times',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const now = yield* DateTime.now
      const days = yield* readDays(c, now)
      const staff = yield* loadActiveStaff(organization.id)
      const free = yield* loadFreeTimes(organization, staff.map(({ id }) => id), days, now)
      const data: Schemas['FreeTime'][] = free.map((time) => ({
        host: staff.find(({ id }) => id === time.hostId)!,
        location_id: time.locationId,
        starts_at: time.startsAt,
        ends_at: time.endsAt,
      }))
      return c.json({ data })
    }),
  ),
)

staffAvailabilityRoutes.get(
  '/open_times',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const now = yield* DateTime.now
      const days = yield* readDays(c, now)
      const program = yield* requireProgramById(organization.id, c.req.query('program_id') ?? '')
      const hosts = yield* loadAppointmentHosts(organization.id, program)
      const open = yield* loadOpenTimes(organization, program, hosts.map(({ id }) => id), days, now)
      const data: Schemas['OpenTime'][] = open.map((time) => ({
        host: hosts.find(({ id }) => id === time.hostId)!,
        starts_at: time.startsAt,
        ends_at: time.endsAt,
      }))
      return c.json({ data })
    }),
  ),
)

staffAvailabilityRoutes.get(
  '/open_times/options',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const now = yield* DateTime.now
      const member = yield* loadMemberById(organization.id, c.req.query('member_id') ?? '')
      const time = yield* readOpenTime(organization.id, c.req.query())
      const { program, occurrence } = yield* findOpenTime(organization, time, member.id, now)
      const data: Schemas['OpenTimeOptions'] = {
        member: { id: member.id, name: member.name, email: member.email },
        rights: yield* getMemberRightsForOccurrence(
          organization.id,
          member.id,
          occurrence,
          program,
          DateTime.formatIso(now),
        ),
        ticket_prices: yield* loadTicketPricesForProgram(organization.id, program.id),
      }
      return c.json({ data })
    }),
  ),
)
