import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { addMembers, closeGyms, createGym, NOW, OCCURRENCE_ID, TICKET_PRICE_ID } from '../../test/gym.ts'
import { CHAINSAW_ID } from '../../test/platform.ts'

afterEach(closeGyms)

const minutesLater = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)

async function openCheckout() {
  const gym = await createGym({ now: NOW })
  addMembers(gym, 1)
  const { data: checkout } = await gym.member(0)<Schemas['Checkout']>('POST', '/member/checkouts', {
    price_id: TICKET_PRICE_ID,
    occurrence_id: OCCURRENCE_ID,
    quantity: 1,
  })
  const { server, alarm } = gym.organization(CHAINSAW_ID)
  const job = () =>
    gym.gym.query('SELECT attempts, run_at AS runAt, failed_at AS failedAt FROM scheduled_jobs').get() as {
      attempts: number
      runAt: string
      failedAt: string | null
    } | null
  return { gym, checkout, server, alarm, job }
}

describe('checkout holds', () => {
  it('releases the spot when the alarm rings after the hold expires', async () => {
    const { gym, server, alarm, job } = await openCheckout()
    expect(alarm()).toBe(minutesLater(30).getTime())
    gym.clock.now = minutesLater(29)
    await server.alarm()
    expect(gym.count('bookings WHERE cancelled_at IS NULL')).toBe(1)
    gym.clock.now = minutesLater(30)
    await server.alarm()
    expect(gym.count('bookings WHERE cancelled_at IS NULL')).toBe(0)
    expect(job()).toBeNull()
  })

  it('keeps a paid spot and drops its job', async () => {
    const { gym, checkout, server, job } = await openCheckout()
    await gym.member(0)('POST', `/member/checkouts/${checkout.id}/test_payment`, {})
    expect(job()).toBeNull()
    gym.clock.now = minutesLater(31)
    await server.alarm()
    expect(gym.count('bookings WHERE cancelled_at IS NULL AND confirmed_at IS NOT NULL')).toBe(1)
  })

  it('retries a failing job later and stops after eight attempts', async () => {
    const consoleError = spyOn(console, 'error').mockImplementation(() => undefined)
    const { gym, server, job } = await openCheckout()
    gym.gym.exec("CREATE TRIGGER refuse BEFORE UPDATE ON bookings BEGIN SELECT RAISE(ABORT, 'disk trouble'); END")
    gym.clock.now = minutesLater(30)
    await server.alarm()
    expect(job()).toEqual({ attempts: 1, runAt: minutesLater(31).toISOString(), failedAt: null })
    for (let attempt = 2; attempt <= 8; attempt += 1) {
      gym.clock.now = new Date(job()!.runAt)
      await server.alarm()
    }
    consoleError.mockRestore()
    expect(job()).toMatchObject({ attempts: 8, failedAt: gym.clock.now.toISOString() })
    expect(gym.count('bookings WHERE cancelled_at IS NULL')).toBe(1)
  })
})
