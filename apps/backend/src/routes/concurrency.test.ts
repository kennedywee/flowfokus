import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { signWorkosWebhook } from '../integrations/workos.ts'
import {
  addMembers,
  closeGyms,
  createGym,
  type Gym,
  KENNEDY_ID,
  LOCATION_ID,
  MEMBER_ID,
  MEMBERSHIP_PRICE_ID,
  NOW,
  NOW_ISO,
  OCCURRENCE_ID,
  payInFull,
  recordSale,
  sellMembership,
  testId,
  TICKET_PRICE_ID,
} from '../test/gym.ts'
import { CHAINSAW_ID } from '../test/platform.ts'

afterEach(closeGyms)

const LIVE_BOOKINGS = `bookings WHERE occurrence_id = '${OCCURRENCE_ID}' AND cancelled_at IS NULL`

const statuses = (results: { status: number }[]) => results.map(({ status }) => status).sort((a, b) => a - b)
const refusals = (results: { code: string | undefined }[]) => results.flatMap(({ code }) => (code ? [code] : []))

const setCapacity = ({ gym }: Gym, capacity: number) =>
  gym.exec(`UPDATE occurrences SET capacity = ${capacity} WHERE id = '${OCCURRENCE_ID}'`)

const checkOutTicket = (gym: Gym, n: number) =>
  gym.member(n)<Schemas['Checkout']>('POST', '/member/checkouts', {
    price_id: TICKET_PRICE_ID,
    occurrence_id: OCCURRENCE_ID,
    quantity: 1,
  })

describe('requests that race', () => {
  it('gives the last spot to one member when several check out together', async () => {
    const gym = await createGym()
    addMembers(gym, 6)
    setCapacity(gym, 1)
    const results = await Promise.all(Array.from({ length: 6 }, (_, n) => checkOutTicket(gym, n)))
    expect(statuses(results)).toEqual([201, 422, 422, 422, 422, 422])
    expect(new Set(refusals(results))).toEqual(new Set(['occurrence_full']))
    expect(gym.count(LIVE_BOOKINGS)).toBe(1)
    expect(gym.count('checkouts')).toBe(1)
  })

  it('gives the last spot to one member when the desk books several together', async () => {
    const gym = await createGym()
    const members = addMembers(gym, 4)
    const holders = []
    for (const { id } of members) holders.push({ id, ...(await sellMembership(gym, id)) })
    setCapacity(gym, 1)
    const results = await Promise.all(
      holders.map(({ id, entitlementId }) =>
        gym.staff('POST', '/staff/bookings', {
          member_id: id,
          occurrence_id: OCCURRENCE_ID,
          entitlement_id: entitlementId,
        }),
      ),
    )
    expect(statuses(results)).toEqual([201, 422, 422, 422])
    expect(gym.count(LIVE_BOOKINGS)).toBe(1)
    expect(gym.count('entitlement_usages')).toBe(1)
  })

  it('returns a use once when cancellations of one booking race', async () => {
    const gym = await createGym()
    const { entitlementId } = await sellMembership(gym)
    await gym.staff('POST', '/staff/bookings', {
      member_id: MEMBER_ID,
      occurrence_id: OCCURRENCE_ID,
      entitlement_id: entitlementId,
    })
    gym.gym.exec(`UPDATE entitlements SET used_count = 2 WHERE id = '${entitlementId}'`)
    const { id } = gym.gym.query('SELECT id FROM bookings').get() as { id: string }
    await Promise.all(
      Array.from({ length: 4 }, () => gym.staff('POST', `/staff/bookings/${id}/cancel`, { reason: 'Race' })),
    )
    expect(gym.gym.query(`SELECT used_count AS n FROM entitlements WHERE id = '${entitlementId}'`).get()).toEqual({
      n: 1,
    })
  })

  it('completes a checkout once when its payment arrives several times', async () => {
    const gym = await createGym()
    addMembers(gym, 1)
    const { data: checkout } = await checkOutTicket(gym, 0)
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        gym.member(0)<Schemas['Checkout']>('POST', `/member/checkouts/${checkout.id}/test_payment`, {}),
      ),
    )
    expect(statuses(results)).toEqual([200, 200, 200, 200])
    expect(['sales', 'payments', 'fulfillments', 'entitlements'].map(gym.count)).toEqual([1, 1, 1, 1])
    expect(gym.count('bookings WHERE confirmed_at IS NOT NULL')).toBe(1)
  })

  it('either pays or cancels a checkout, never both', async () => {
    const gym = await createGym()
    addMembers(gym, 1)
    const { data: checkout } = await checkOutTicket(gym, 0)
    const send = (action: string) => gym.member(0)('POST', `/member/checkouts/${checkout.id}/${action}`, {})
    const results = await Promise.all([send('cancel'), send('test_payment'), send('cancel'), send('test_payment')])
    expect(new Set(refusals(results))).toEqual(new Set(['checkout_closed']))
    const paid = gym.count("checkouts WHERE status = 'paid'")
    expect(gym.count('sales')).toBe(paid)
    expect(gym.count(LIVE_BOOKINGS)).toBe(paid)
  })

  it('records one sale when a request with the same key is sent twice', async () => {
    const gym = await createGym()
    const body = { member_id: MEMBER_ID, location_id: LOCATION_ID, price_id: MEMBERSHIP_PRICE_ID }
    const results = await Promise.all(
      Array.from({ length: 3 }, () => gym.staff<Schemas['Sale']>('POST', '/staff/sales', body, 'same-key')),
    )
    expect(statuses(results)).toEqual([200, 200, 201])
    expect(new Set(results.map(({ data }) => data.id)).size).toBe(1)
    expect(gym.count('sales')).toBe(1)
  })

  it('gives every sale its own number from the counter', async () => {
    const gym = await createGym()
    const saved = await gym.staff('PATCH', '/staff/organization', {
      sale_number_prefix: 'S-',
      sale_number_suffix: '/A',
      next_sale_number: 2001,
    })
    expect(saved.status).toBe(200)
    const sales = await Promise.all(Array.from({ length: 5 }, () => recordSale(gym)))
    expect(sales.map(({ number }) => number).sort()).toEqual([1, 2, 3, 4, 5].map((n) => `S-200${n}/A`))
  })

  it('takes one payment when two would overpay the sale', async () => {
    const gym = await createGym()
    const sale = await recordSale(gym)
    const pay = () =>
      gym.staff('POST', `/staff/sales/${sale.id}/payments`, { amount_minor: sale.total_minor, method: 'cash' })
    const results = await Promise.all([pay(), pay(), pay()])
    expect(statuses(results)).toEqual([201, 422, 422])
    expect(gym.count('payments')).toBe(1)
  })

  it('refuses the refund that would pass its payment', async () => {
    const gym = await createGym()
    const sale = await payInFull(gym, await recordSale(gym))
    const refund = () =>
      gym.staff('POST', `/staff/sales/${sale.id}/refunds`, {
        payment_id: sale.payments[0]!.id,
        amount_minor: sale.total_minor,
        reason: 'Moved away',
      })
    const results = await Promise.all([refund(), refund()])
    expect(statuses(results)).toEqual([201, 422])
    expect(refusals(results)).toEqual(['refund_exceeds_payment'])
  })

  it('either voids a sale or takes money for it, never both', async () => {
    const gym = await createGym()
    const sale = await recordSale(gym)
    const results = await Promise.all([
      gym.staff('POST', `/staff/sales/${sale.id}/void`, { reason: 'Mistake' }),
      gym.staff('POST', `/staff/sales/${sale.id}/payments`, { amount_minor: sale.total_minor, method: 'cash' }),
      gym.staff('POST', `/staff/sales/${sale.id}/fulfill`, { early_reason: 'Regular' }),
    ])
    expect(refusals(results).length).toBeGreaterThan(0)
    const voided = gym.count('sales WHERE voided_at IS NOT NULL')
    expect(gym.count('payments') + gym.count('fulfillments') > 0).toBe(voided === 0)
  })

  it('adds renewed time end to end without overlap', async () => {
    const gym = await createGym()
    await sellMembership(gym)
    const renewals = await Promise.all(
      Array.from({ length: 3 }, () =>
        gym.staff<Schemas['Sale']>('POST', `/staff/members/${MEMBER_ID}/renewals`, { location_id: LOCATION_ID }),
      ),
    )
    expect(statuses(renewals)).toEqual([201, 201, 201])
    const paid = await Promise.all(renewals.map(({ data }) => payInFull(gym, data)))
    await Promise.all(paid.map(({ id }) => gym.staff('POST', `/staff/sales/${id}/fulfill`, {})))
    const periods = gym.gym
      .query('SELECT starts_at AS startsAt, ends_at AS endsAt FROM membership_periods ORDER BY starts_at')
      .all() as { startsAt: string; endsAt: string }[]
    expect(periods).toHaveLength(4)
    for (const [i, period] of periods.slice(1).entries()) expect(period.startsAt).toBe(periods[i]!.endsAt)
  })

  it('links one sign-in when several with the same email join at once', async () => {
    const gym = await createGym()
    addMembers(gym, 3, false)
    gym.gym.exec("DELETE FROM members WHERE name IN ('Racer 1', 'Racer 2')")
    for (const n of [0, 1, 2]) gym.workosUsers.set(`user_racer_${n}`, { email: 'racer0@example.test', email_verified: true })
    const results = await Promise.all([0, 1, 2].map((n) => gym.member(n)('POST', '/member/join', { name: 'Racer' })))
    expect(statuses(results)).toEqual([200, 422, 422])
    expect(gym.count("members WHERE user_id IS NOT NULL AND name LIKE 'Racer%'")).toBe(1)
  })

  it('refuses a booking when the time was cancelled', async () => {
    const gym = await createGym()
    const { entitlementId } = await sellMembership(gym)
    const results = await Promise.all([
      gym.staff('POST', `/staff/occurrences/${OCCURRENCE_ID}/cancel`, { reason: 'Coach is sick' }),
      gym.staff('POST', '/staff/bookings', {
        member_id: MEMBER_ID,
        occurrence_id: OCCURRENCE_ID,
        entitlement_id: entitlementId,
      }),
    ])
    expect(results[0].status).toBe(200)
    expect(gym.count(LIVE_BOOKINGS)).toBe(0)
  })
})

describe('large and late writes', () => {
  it('cancels a time with 120 bookings and returns every use', async () => {
    const gym = await createGym()
    const { entitlementId } = await sellMembership(gym)
    setCapacity(gym, 200)
    gym.gym.exec(`UPDATE entitlements SET used_count = 120 WHERE id = '${entitlementId}'`)
    for (let i = 0; i < 120; i += 1) {
      gym.gym.exec(`
        INSERT INTO bookings (id, organization_id, guest_name, holder_member_id, occurrence_id, entitlement_id, confirmed_at, created_at, updated_at)
        VALUES ('${testId(1000 + i)}', '${CHAINSAW_ID}', 'Guest ${i}', '${MEMBER_ID}', '${OCCURRENCE_ID}', '${entitlementId}', '${NOW_ISO}', '${NOW_ISO}', '${NOW_ISO}');
        INSERT INTO entitlement_usages (id, organization_id, entitlement_id, booking_id, used_at, created_at, updated_at)
        VALUES ('${testId(5000 + i)}', '${CHAINSAW_ID}', '${entitlementId}', '${testId(1000 + i)}', '${NOW_ISO}', '${NOW_ISO}', '${NOW_ISO}');
      `)
    }
    const { status } = await gym.staff('POST', `/staff/occurrences/${OCCURRENCE_ID}/cancel`, { reason: 'Coach is sick' })
    expect(status).toBe(200)
    expect(gym.count(LIVE_BOOKINGS)).toBe(0)
    expect(gym.count(`entitlements WHERE id = '${entitlementId}' AND used_count = 0`)).toBe(1)
  })

  it('revokes a sale with 150 entitlements', async () => {
    const gym = await createGym()
    const { sale } = await sellMembership(gym)
    const grant = gym.gym.query('SELECT id FROM benefit_grants').get() as { id: string }
    for (let i = 0; i < 150; i += 1) {
      gym.gym.exec(`
        INSERT INTO entitlements (id, organization_id, benefit_grant_id, member_id, kind, name, starts_at, ends_at, created_at, updated_at)
        VALUES ('${testId(2000 + i)}', '${CHAINSAW_ID}', '${grant.id}', '${MEMBER_ID}', 'gym_access', 'Extra ${i}', '${NOW_ISO}', '2027-12-01T00:00:00.000Z', '${NOW_ISO}', '${NOW_ISO}')
      `)
    }
    const { status } = await gym.staff('POST', `/staff/sales/${sale.id}/revoke`, { reason: 'Chargeback' })
    expect(status).toBe(200)
    expect(gym.count('entitlements WHERE revoked_at IS NULL')).toBe(0)
  })

  it('finds an older member by name after the newest 500', async () => {
    const gym = await createGym()
    const insert = gym.gym.query(
      'INSERT INTO members (id, organization_id, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    insert.run(testId(9), CHAINSAW_ID, 'Zebediah Oldest', 'zeb@example.test', '2020-01-01T00:00:00.000Z', NOW_ISO)
    for (let i = 0; i < 520; i += 1) {
      insert.run(testId(20000 + i), CHAINSAW_ID, `Member ${i}`, `member${i}@example.test`, NOW_ISO, NOW_ISO)
    }
    const { data } = await gym.staff<Schemas['Member'][]>('GET', '/staff/members?q=zebediah')
    expect(data.map(({ name }) => name)).toEqual(['Zebediah Oldest'])
  })

  it('saves nothing when a product has no variants', async () => {
    const gym = await createGym()
    const before = gym.count('products')
    const { status } = await gym.staff('POST', '/staff/products', { name: 'Empty', variants: [] })
    expect(status).toBe(422)
    expect(gym.count('products')).toBe(before)
  })

  it('keeps a rejoined teammate when an old membership deletion arrives late', async () => {
    const { app, env, directory } = await createGym()
    directory.exec(`UPDATE organization_memberships SET workos_id = 'om_current' WHERE user_id = '${KENNEDY_ID}'`)
    const body = JSON.stringify({
      id: 'event_old_om_deleted',
      event: 'organization_membership.deleted',
      created_at: '2026-12-14T03:59:00.000Z',
      data: { id: 'om_previous', organization_id: 'org_chainsaw', user_id: 'user_kennedy', status: 'active' },
    })
    const secret = 'whsec_test_secret_123456'
    const signature = await signWorkosWebhook(body, secret, NOW)
    const res = await app.request(
      '/webhooks/workos',
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'WorkOS-Signature': signature }, body },
      { ...env, WORKOS_WEBHOOK_SECRET: secret },
    )
    expect(res.status).toBe(200)
    expect(
      directory.query("SELECT workos_deleted_at AS n FROM organization_memberships WHERE workos_id = 'om_current'").get(),
    ).toEqual({ n: null })
  })
})
