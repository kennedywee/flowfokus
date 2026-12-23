import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { addMembers, closeGyms, createGym, NOW, OCCURRENCE_ID, TICKET_PRICE_ID } from '../../test/gym.ts'
import { CHAINSAW_ID, loadOrganizationMigrations } from '../../test/platform.ts'
import { createTestStorage } from '../../test/storage.ts'
import type { EnvBindings } from '../../env.ts'
import type { Caller } from '../caller.ts'
import { OrganizationServer } from '../server.ts'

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
    gym.gym
      .query("SELECT attempts, run_at AS runAt, failed_at AS failedAt FROM scheduled_jobs WHERE kind = 'release_checkout_hold'")
      .get() as {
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

describe('the alarm', () => {
  it('keeps the earlier time when a request and an alarm schedule side by side', async () => {
    const { sqlite, storage, alarm } = createTestStorage()
    let slow: Promise<void> | null = null
    const getAlarm = async () => {
      const scheduled = await storage.getAlarm()
      const wait = slow
      slow = null
      await wait
      return scheduled
    }
    const server = new OrganizationServer({
      storage: { ...storage, getAlarm } as DurableObjectStorage,
      env: { FLOWFOKUS_ENV: 'test' } as EnvBindings,
      migrations: loadOrganizationMigrations(),
      now: () => NOW,
    })
    await server.start(() => Promise.resolve(null))
    const addJob = (id: string, runAt: Date) =>
      sqlite
        .query(
          `INSERT INTO scheduled_jobs (id, organization_id, kind, subject_id, run_at, created_at, updated_at)
           VALUES (?, ?, 'release_checkout_hold', ?, ?, ?, ?)`,
        )
        .run(id, CHAINSAW_ID, id, runAt.toISOString(), NOW.toISOString(), NOW.toISOString())

    let answer = () => {}
    slow = new Promise((resolve) => {
      answer = resolve
    })
    addJob('later', minutesLater(30))
    const caller = { area: 'public', organization: { id: CHAINSAW_ID } } as Caller
    const request = server.handle(new Request('https://gym.test/nothing'), caller)
    await Bun.sleep(5)
    addJob('sooner', minutesLater(1))
    const ring = server.alarm()
    await Bun.sleep(5)
    answer()
    await Promise.all([request, ring])
    expect(alarm()).toBe(minutesLater(1).getTime())
  })
})
