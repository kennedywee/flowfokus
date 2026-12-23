import { describe, expect, it } from 'bun:test'
import { DateTime } from 'effect'
import { dayRangeInTimeZone } from './time.ts'

const range = (now: string, zone: string, days: number) => {
  const { from, to } = dayRangeInTimeZone(DateTime.makeUnsafe(now), zone, days)
  return [DateTime.formatIso(from), DateTime.formatIso(to)]
}

describe('dayRangeInTimeZone', () => {
  it('starts and ends at midnight in the zone', () => {
    expect(range('2026-12-14T04:00:00.000Z', 'Asia/Kuala_Lumpur', 1)).toEqual([
      '2026-12-13T16:00:00.000Z',
      '2026-12-14T16:00:00.000Z',
    ])
  })

  it('ends at midnight after a day that has no midnight', () => {
    expect(range('2026-03-08T12:00:00.000Z', 'America/Havana', 1)).toEqual([
      '2026-03-08T05:00:00.000Z',
      '2026-03-09T04:00:00.000Z',
    ])
  })
})
