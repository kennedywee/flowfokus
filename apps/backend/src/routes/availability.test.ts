import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { openStarts, withoutPeriods } from '../organization/domain/availability/periods.ts'
import {
  addMembers,
  closeGyms,
  createGym,
  type Gym,

  LOCATION_ID,
  MEMBER_ID,
  payInFull,
  sellMembership,
} from '../test/gym.ts'

afterEach(closeGyms)

const HOST_ID = '00000000-0000-4000-8000-000000000034'
const DAY = '2026-12-15'
const TUESDAY = { location_id: LOCATION_ID, weekday: 2, starts_at: '09:00', ends_at: '12:00' }
const at = (clock: string) => new Date(`${DAY}T${clock}:00+08:00`).toISOString()

async function openGym() {
  const gym = await createGym()
  const add = async (name: string, minutes: number) => {
    const program = await gym.staff<Schemas['ProgramDetail']>('POST', '/staff/programs', {
      name,
      kind: 'appointment',
      location_id: LOCATION_ID,
      capacity: 1,
      duration_minutes: minutes,
      host_ids: [HOST_ID],
    })
    expect(program.status).toBe(201)
    return program.data.id
  }
  const programId = await add('Personal training', 60)
  const saved = await gym.staff<Schemas['HostAvailability']>('PUT', `/staff/hosts/${HOST_ID}/hours`, {
    hours: [TUESDAY],
  })
  expect(saved).toMatchObject({ status: 200, data: { id: HOST_ID, hours: [TUESDAY], time_off: [] } })
  const starts = async (id = programId) => {
    const open = await gym.staff<Schemas['OpenTime'][]>(
      'GET',
      `/staff/open_times?program_id=${id}&from=${DAY}&days=1`,
    )
    expect(open.status).toBe(200)
    return open.data.map(({ starts_at }) => starts_at)
  }
  const time = (clock: string, id = programId) => ({ program_id: id, host_id: HOST_ID, starts_at: at(clock) })
  return { ...gym, add, programId, starts, time }
}

async function entitle(gym: Pick<Gym, 'staff' | 'gym'>, memberId = MEMBER_ID) {
  const { sale, entitlementId } = await sellMembership(gym, memberId)
  gym.gym.query(`UPDATE entitlements SET program_ids = '[]', program_kind = NULL WHERE id = ?`).run(entitlementId)
  return { saleId: sale.id, entitlementId }
}

describe('open time rules', () => {
  const minute = 60_000

  it('keeps every open time in place around a booking', () => {
    const day = { start: 0, end: 200 * minute }
    expect(openStarts(day, 60, [], -1)).toEqual([0, 60 * minute, 120 * minute])
    expect(openStarts(day, 60, [{ start: 30 * minute, end: 60 * minute }], -1)).toEqual([60 * minute, 120 * minute])
    expect(openStarts(day, 60, [], 0)).toEqual([60 * minute, 120 * minute])
  })

  it('cuts taken periods out of the working hours', () => {
    const taken = [
      { start: 40, end: 60 },
      { start: 0, end: 10 },
      { start: 50, end: 70 },
    ]
    expect(withoutPeriods({ start: 0, end: 100 }, taken)).toEqual([
      { start: 10, end: 40 },
      { start: 70, end: 100 },
    ])
  })
})

describe('working hours', () => {
  it('opens times in the working hours, and closes time off', async () => {
    const gym = await openGym()
    expect(await gym.starts()).toEqual([at('09:00'), at('10:00'), at('11:00')])

    const part = await gym.staff<Schemas['HostAvailability']>('POST', `/staff/hosts/${HOST_ID}/time_off`, {
      from: DAY,
      starts_at: '10:30',
      ends_at: '11:00',
    })
    expect(part.status).toBe(201)
    expect(await gym.starts()).toEqual([at('09:00'), at('11:00')])

    const free = await gym.staff<Schemas['FreeTime'][]>('GET', `/staff/free_times?from=${DAY}&days=1`)
    expect(free.data.map(({ starts_at, ends_at }) => [starts_at, ends_at])).toEqual([
      [at('09:00'), at('10:30')],
      [at('11:00'), at('12:00')],
    ])

    const removed = await gym.staff<Schemas['HostAvailability']>(
      'DELETE',
      `/staff/hosts/${HOST_ID}/time_off/${part.data.time_off[0]!.id}`,
    )
    expect(removed.data.time_off).toEqual([])
    await gym.staff('POST', `/staff/hosts/${HOST_ID}/time_off`, { from: '2026-12-14', to: DAY })
    expect(await gym.starts()).toEqual([])
  })

  it('refuses hours that cannot be true', async () => {
    const gym = await openGym()
    const save = (hours: unknown) => gym.staff('PUT', `/staff/hosts/${HOST_ID}/hours`, { hours })
    const refused = await Promise.all([
      save([{ ...TUESDAY, ends_at: '09:00' }]),
      save([{ ...TUESDAY, weekday: 7 }]),
      save([{ ...TUESDAY, location_id: HOST_ID }]),
      save([TUESDAY, { ...TUESDAY, starts_at: '11:00', ends_at: '13:00' }]),
      save('always'),
      gym.staff('POST', `/staff/hosts/${HOST_ID}/time_off`, { from: '2026-02-31' }),
      gym.staff('POST', `/staff/hosts/${HOST_ID}/time_off`, { from: DAY, to: '2026-12-14' }),
      gym.staff('POST', `/staff/hosts/${HOST_ID}/time_off`, { from: '2026-12-01' }),
    ])
    expect(refused.map(({ status }) => status)).toEqual(Array.from({ length: 8 }, () => 422))
    expect(await gym.starts()).toHaveLength(3)
    expect((await gym.staff('PUT', `/staff/hosts/${MEMBER_ID}/hours`, { hours: [] })).status).toBe(404)
  })

  it('lets only people who manage programs change hours', async () => {
    const gym = await openGym()
    const reader = gym.staffWith(['programs:read'])
    expect((await reader('GET', '/staff/availability')).status).toBe(200)
    expect((await reader('PUT', `/staff/hosts/${HOST_ID}/hours`, { hours: [] })).status).toBe(403)
    expect((await reader('POST', `/staff/hosts/${HOST_ID}/time_off`, { from: DAY })).status).toBe(403)
    expect(await gym.starts()).toHaveLength(3)
  })
})

describe('booking an open time', () => {
  it('books it, keeps the host busy for every program, and opens it again when cancelled', async () => {
    const gym = await openGym()
    const massage = await gym.add('Massage', 30)
    const { entitlementId } = await entitle(gym)
    const query = new URLSearchParams({ ...gym.time('10:00'), member_id: MEMBER_ID })
    const options = await gym.staff<Schemas['OpenTimeOptions']>('GET', `/staff/open_times/options?${query}`)
    expect(options.data.rights.map(({ id }) => id)).toEqual([entitlementId])

    const body = { member_id: MEMBER_ID, entitlement_id: entitlementId, open_time: gym.time('10:00') }
    const booked = await gym.staff<Schemas['Roster']>('POST', '/staff/bookings', body)
    expect(booked.status).toBe(201)
    expect(booked.data.program.hosts.map(({ id }) => id)).toEqual([HOST_ID])
    expect((await gym.staff('POST', '/staff/bookings', body)).status).toBe(200)
    expect(gym.count('bookings WHERE cancelled_at IS NULL AND occurrence_id IN (SELECT id FROM occurrences WHERE host_id IS NOT NULL)')).toBe(1)

    expect(await gym.starts()).toEqual([at('09:00'), at('11:00')])
    expect(await gym.starts(massage)).toEqual([at('09:00'), at('09:30'), at('11:00'), at('11:30')])

    const cancelled = await gym.staff('POST', `/staff/bookings/${booked.data.bookings[0]!.id}/cancel`, { reason: 'Sick' })
    expect(cancelled.status).toBe(200)
    expect(await gym.starts()).toHaveLength(3)
    expect((await gym.staff('POST', '/staff/bookings', body)).status).toBe(201)
  })

  it('gives one time to one member when many ask at once', async () => {
    const gym = await openGym()
    const racers = await Promise.all(
      addMembers(gym, 5).map(async ({ id }) => ({ id, ...(await entitle(gym, id)) })),
    )
    const results = await Promise.all(
      racers.map(({ id, entitlementId }) =>
        gym.staff('POST', '/staff/bookings', {
          member_id: id,
          entitlement_id: entitlementId,
          open_time: gym.time('09:00'),
        }),
      ),
    )
    expect(results.filter(({ status }) => status === 201)).toHaveLength(1)
    expect(results.filter(({ code }) => code === 'occurrence_unavailable')).toHaveLength(4)
    expect(gym.count('occurrences WHERE host_id IS NOT NULL')).toBe(1)
  })

  it('refuses a time that is not open and leaves nothing behind', async () => {
    const gym = await openGym()
    const { entitlementId } = await entitle(gym)
    const book = (open_time: unknown, extra = {}) =>
      gym.staff('POST', '/staff/bookings', { member_id: MEMBER_ID, entitlement_id: entitlementId, open_time, ...extra })
    expect((await book(gym.time('09:15'))).code).toBe('occurrence_unavailable')
    expect((await book({ ...gym.time('09:00'), host_id: MEMBER_ID })).code).toBe('occurrence_unavailable')
    expect((await book(gym.time('09:00'), { occurrence_id: gym.programId })).status).toBe(400)
    expect((await book({ program_id: gym.programId })).status).toBe(400)
    expect((await book(gym.time('09:00'), { entitlement_id: MEMBER_ID })).status).not.toBe(201)
    expect(gym.count('occurrences WHERE host_id IS NOT NULL')).toBe(0)
  })

  it('keeps a time for an unpaid ticket, and opens it when the sale is void or revoked', async () => {
    const gym = await openGym()
    const program = await gym.staff<Schemas['ProgramDetail']>('POST', `/staff/programs/${gym.programId}/tickets`, {
      label: 'One session',
      amount_minor: 9000,
    })
    const sell = (memberId: string, key?: string) =>
      gym.staff<Schemas['Sale']>(
        'POST',
        '/staff/sales',
        {
          member_id: memberId,
          location_id: LOCATION_ID,
          price_id: program.data.ticket!.prices[0]!.id,
          open_time: gym.time('10:00'),
        },
        key,
      )
    const sale = await sell(MEMBER_ID, 'open-time-sale')
    expect(sale.status).toBe(201)
    expect((await sell(MEMBER_ID, 'open-time-sale')).data.id).toBe(sale.data.id)
    expect(await gym.starts()).toHaveLength(2)
    const schedule = () => gym.staff<Schemas['ScheduleEntry'][]>('GET', `/staff/occurrences?from=${DAY}&days=1`)
    const made = async () => (await schedule()).data.filter(({ from_open_time }) => from_open_time)
    expect(await made()).toMatchObject([{ starts_at: at('10:00'), spots_taken: 0, program: { host_name: expect.any(String) } }])

    const [other] = addMembers(gym, 1)
    expect((await sell(other!.id)).code).toBe('occurrence_unavailable')
    const [kept] = await made()
    expect(kept).toMatchObject({ spots_left: 0, bookable: false })
    const { entitlementId } = await entitle(gym, other!.id)
    const intoKept = { member_id: other!.id, occurrence_id: kept!.id }
    expect((await gym.staff('POST', '/staff/bookings', { ...intoKept, entitlement_id: entitlementId })).code).toBe('occurrence_full')
    const ticket = { ...intoKept, location_id: LOCATION_ID, price_id: program.data.ticket!.prices[0]!.id }
    expect((await gym.staff('POST', '/staff/sales', ticket)).code).toBe('occurrence_full')

    expect((await gym.staff('POST', `/staff/sales/${sale.data.id}/void`, { reason: 'Mistake' })).status).toBeLessThan(300)
    expect(await gym.starts()).toHaveLength(3)
    expect(await made()).toEqual([])

    const second = await sell(other!.id)
    expect(second.status).toBe(201)
    await payInFull(gym, second.data)
    const delivered = await gym.staff<Schemas['Sale']>('POST', `/staff/sales/${second.data.id}/fulfill`, {})
    expect(delivered.status).toBe(201)
    expect(await gym.starts()).toHaveLength(2)
    const revoked = await gym.staff('POST', `/staff/sales/${second.data.id}/revoke`, { reason: 'Refunded' })
    expect(revoked.status).toBeLessThan(300)
    expect(await gym.starts()).toHaveLength(3)
  })
})
