import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { CHAINSAW_ID } from '../test/platform.ts'
import { addMembers, closeGyms, createGym, NOW, NOW_ISO, PROGRAM_ID, testId } from '../test/gym.ts'

afterEach(closeGyms)

const HOUR_MS = 3_600_000
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR_MS).toISOString()

describe('recent bookings', () => {
  it('lists coming sessions first, soonest first, then the ten latest earlier ones', async () => {
    const gym = await createGym()
    const [member] = addMembers(gym, 1)
    let created = 0
    const book = (name: string, startsIn: number, cancelled = false) => {
      created += 1
      const occurrenceId = testId(1000 + created)
      gym.gym
        .query(
          `INSERT INTO occurrences (id, organization_id, program_id, starts_at, ends_at, capacity, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 10, ?, ?)`,
        )
        .run(occurrenceId, CHAINSAW_ID, PROGRAM_ID, at(startsIn), at(startsIn + 1), NOW_ISO, NOW_ISO)
      gym.gym
        .query(
          `INSERT INTO bookings (id, organization_id, member_id, holder_member_id, occurrence_id, confirmed_at, cancelled_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(testId(2000 + created), CHAINSAW_ID, member!.id, member!.id, occurrenceId, NOW_ISO, cancelled ? NOW_ISO : null, at(created), NOW_ISO)
      return [testId(2000 + created), name] as const
    }
    const names = new Map([
      book('next', 24),
      book('later', 72),
      book('cancelled', 48, true),
      ...Array.from({ length: 11 }, (_, n) => book(`past ${n + 1}`, -24 * (n + 1))),
    ])
    const expected = ['next', 'later', 'cancelled', ...Array.from({ length: 9 }, (_, n) => `past ${n + 1}`)]
    const list = await gym.member(0)<Schemas['MemberBooking'][]>('GET', '/member/bookings')
    expect(list.data.map(({ id }) => names.get(id)!)).toEqual(expected)
    const detail = await gym.staff<Schemas['MemberDetail']>('GET', `/staff/members/${member!.id}`)
    expect(detail.data.bookings.map(({ id }) => names.get(id)!)).toEqual(expected)
  })
})
