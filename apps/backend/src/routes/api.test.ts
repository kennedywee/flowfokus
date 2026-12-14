import { afterEach, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Schemas } from '@flowfokus/api'
import { createApp } from '../app.ts'
import type { EnvBindings } from '../env.ts'
import { ORGANIZATION_HEADER } from '../http/organization.ts'
import { signWorkosWebhook } from '../integrations/workos.ts'
import { createTestD1, type TestD1 } from '../test/d1.ts'

const SEED_SQL = readFileSync(resolve(import.meta.dirname, '../../seeds/local.sql'), 'utf8')
const NOW = new Date('2026-12-14T04:00:00.000Z')
const DEMO_TOKEN = 'flowfokus-test-demo-token-123456'
const WEBHOOK_SECRET = 'whsec_test_secret_123456'

function demoEnv(d1: D1Database, overrides: Partial<EnvBindings> = {}): EnvBindings {
  return {
    DB: d1,
    FLOWFOKUS_ENV: 'test',
    FLOWFOKUS_DEMO_MODE: 'true',
    FLOWFOKUS_DEMO_TOKEN: DEMO_TOKEN,
    FLOWFOKUS_TEST_PAYMENTS: 'true',
    WORKOS_WEBHOOK_SECRET: WEBHOOK_SECRET,
    WORKER_SECRET: 'test-worker-secret-123456',
    ...overrides,
  }
}

function staffHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: `Bearer ${DEMO_TOKEN}`,
    [ORGANIZATION_HEADER]: 'chainsaw',
    'Content-Type': 'application/json',
    ...extra,
  }
}

describe('full Hono API end-to-end flows', () => {
  const dbs: TestD1[] = []

  function setup() {
    const testDb = createTestD1()
    dbs.push(testDb)
    testDb.sqlite.exec(SEED_SQL)
    const app = createApp({ now: () => NOW })
    return { testDb, app, env: demoEnv(testDb.d1) }
  }

  afterEach(() => {
    while (dbs.length > 0) {
      dbs.pop()?.close()
    }
  })

  it('handles staff auth, memberships, organization settings, locations, and overview', async () => {
    const { app, env } = setup()

    const noAuth = await app.request('/staff/organization', { headers: { [ORGANIZATION_HEADER]: 'chainsaw' } }, env)
    expect(noAuth.status).toBe(401)

    const prodDemo = await app.request(
      '/staff/organization',
      { headers: staffHeaders() },
      { ...env, FLOWFOKUS_ENV: 'production' },
    )
    expect(prodDemo.status).toBe(503)

    const membershipsRes = await app.request(
      '/staff/memberships',
      { headers: { Authorization: `Bearer ${DEMO_TOKEN}` } },
      env,
    )
    expect(membershipsRes.status).toBe(200)
    const membershipsBody = (await membershipsRes.json()) as { data: Schemas['StaffMembership'][] }
    expect(membershipsBody.data).toHaveLength(1)
    expect(membershipsBody.data[0]?.slug).toBe('chainsaw')

    const orgRes = await app.request('/staff/organization', { headers: staffHeaders() }, env)
    expect(orgRes.status).toBe(200)
    const orgBody = (await orgRes.json()) as { data: Schemas['StaffOrganization'] }
    expect(orgBody.data.slug).toBe('chainsaw')
    expect(orgBody.data.actor.demo).toBe(true)

    const patchOrg = await app.request(
      '/staff/organization',
      {
        method: 'PATCH',
        headers: staffHeaders(),
        body: JSON.stringify({ sale_number_prefix: 'INV-', next_sale_number: 2000 }),
      },
      env,
    )
    expect(patchOrg.status).toBe(200)
    const patchedBody = (await patchOrg.json()) as { data: Schemas['StaffOrganization'] }
    expect(patchedBody.data.sale_number_prefix).toBe('INV-')
    expect(patchedBody.data.next_sale_number).toBe(2000)

    const locRes = await app.request(
      '/staff/locations',
      {
        method: 'POST',
        headers: staffHeaders(),
        body: JSON.stringify({ name: 'Annex', address: '10 Jalan Maarof' }),
      },
      env,
    )
    expect(locRes.status).toBe(201)

    const overviewRes = await app.request('/staff/overview', { headers: staffHeaders() }, env)
    expect(overviewRes.status).toBe(200)
    const overviewBody = (await overviewRes.json()) as { data: Schemas['StaffOverview'] }
    expect(overviewBody.data.member_count).toBe(1)
    expect(overviewBody.data.money?.collected_today_minor).toBe(0)
  })

  it('runs the full catalog, sale, payment, refund, fulfillment, booking, and renewal cycle', async () => {
    const { app, env } = setup()

    const memberRes = await app.request(
      '/staff/members',
      {
        method: 'POST',
        headers: staffHeaders(),
        body: JSON.stringify({ name: 'Jamie Lee', email: 'jamie@example.test' }),
      },
      env,
    )
    expect(memberRes.status).toBe(201)
    const member = ((await memberRes.json()) as { data: Schemas['Member'] }).data

    const productRes = await app.request(
      '/staff/products',
      {
        method: 'POST',
        headers: staffHeaders(),
        body: JSON.stringify({
          name: 'Pro Plan',
          kind: 'membership',
          published: true,
          variants: [
            {
              name: 'Monthly',
              benefits: [{ kind: 'program_access', name: 'All classes', program_kind: 'group_class' }],
              price: { label: '30 days', amount_minor: 25000, duration_days: 30 },
            },
          ],
        }),
      },
      env,
    )
    expect(productRes.status).toBe(201)
    const product = ((await productRes.json()) as { data: Schemas['StaffProduct'] }).data
    const priceId = product.prices[0]!.id

    const saleRes = await app.request(
      '/staff/sales',
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'sale-key-0001' }),
        body: JSON.stringify({
          member_id: member.id,
          location_id: '00000000-0000-4000-8000-000000000003',
          price_id: priceId,
        }),
      },
      env,
    )
    expect(saleRes.status).toBe(201)
    const sale = ((await saleRes.json()) as { data: Schemas['Sale'] }).data
    expect(sale.total_minor).toBe(25000)
    expect(sale.payment_status).toBe('unpaid')

    const replaySale = await app.request(
      '/staff/sales',
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'sale-key-0001' }),
        body: JSON.stringify({
          member_id: member.id,
          location_id: '00000000-0000-4000-8000-000000000003',
          price_id: priceId,
        }),
      },
      env,
    )
    expect(replaySale.status).toBe(200)

    const payRes = await app.request(
      `/staff/sales/${sale.id}/payments`,
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'pay-key-0001' }),
        body: JSON.stringify({ amount_minor: 25000, method: 'cash' }),
      },
      env,
    )
    expect(payRes.status).toBe(201)
    const paidSale = ((await payRes.json()) as { data: Schemas['Sale'] }).data
    expect(paidSale.payment_status).toBe('paid')

    const fulfillRes = await app.request(
      `/staff/sales/${sale.id}/fulfill`,
      {
        method: 'POST',
        headers: staffHeaders(),
        body: JSON.stringify({}),
      },
      env,
    )
    expect(fulfillRes.status).toBe(201)
    const fulfilledSale = ((await fulfillRes.json()) as { data: Schemas['Sale'] }).data
    expect(fulfilledSale.fulfilled).toBe(true)
    expect(fulfilledSale.fulfillment?.membership_period).not.toBeNull()

    const detailRes = await app.request(`/staff/members/${member.id}`, { headers: staffHeaders() }, env)
    expect(detailRes.status).toBe(200)
    const detail = ((await detailRes.json()) as { data: Schemas['MemberDetail'] }).data
    expect(detail.entitlements).toHaveLength(1)
    expect(detail.renewal?.amount_minor).toBe(25000)

    const renewRes = await app.request(
      `/staff/members/${member.id}/renewals`,
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'renew-key-0001' }),
        body: JSON.stringify({ location_id: '00000000-0000-4000-8000-000000000003' }),
      },
      env,
    )
    expect(renewRes.status).toBe(201)
    const renewed = ((await renewRes.json()) as { data: Schemas['Sale'] }).data
    expect(renewed.renewal).toBe(true)
    expect(renewed.total_minor).toBe(25000)

    const voidRes = await app.request(
      `/staff/sales/${renewed.id}/void`,
      {
        method: 'POST',
        headers: staffHeaders(),
        body: JSON.stringify({ reason: 'Mistake' }),
      },
      env,
    )
    expect(voidRes.status).toBe(200)
    expect(((await voidRes.json()) as { data: Schemas['Sale'] }).data.payment_status).toBe('void')

    const refundRes = await app.request(
      `/staff/sales/${sale.id}/refunds`,
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'refund-key-0001' }),
        body: JSON.stringify({
          payment_id: paidSale.payments[0]!.id,
          amount_minor: 5000,
          reason: 'Goodwill discount',
        }),
      },
      env,
    )
    expect(refundRes.status).toBe(201)
    expect(((await refundRes.json()) as { data: Schemas['Sale'] }).data.refunded_minor).toBe(5000)

    const programRes = await app.request(
      '/staff/programs',
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'prog-key-0001' }),
        body: JSON.stringify({
          name: 'Evening Boxing',
          kind: 'group_class',
          location_id: '00000000-0000-4000-8000-000000000003',
          capacity: 10,
          duration_minutes: 60,
          host_ids: ['00000000-0000-4000-8000-000000000034'],
        }),
      },
      env,
    )
    expect(programRes.status).toBe(201)
    const program = ((await programRes.json()) as { data: Schemas['ProgramDetail'] }).data

    const schedRes = await app.request(
      `/staff/programs/${program.id}/occurrences`,
      {
        method: 'POST',
        headers: staffHeaders(),
        body: JSON.stringify({ date: '2026-12-16', time: '18:00', weeks: 1 }),
      },
      env,
    )
    expect(schedRes.status).toBe(201)
    const occId = ((await schedRes.json()) as { data: Schemas['ProgramDetail'] }).data.occurrences[0]!.id

    const bookRes = await app.request(
      '/staff/bookings',
      {
        method: 'POST',
        headers: staffHeaders(),
        body: JSON.stringify({
          member_id: member.id,
          occurrence_id: occId,
          entitlement_id: detail.entitlements[0]!.id,
        }),
      },
      env,
    )
    expect(bookRes.status).toBe(201)
    const roster = ((await bookRes.json()) as { data: Schemas['Roster'] }).data
    expect(roster.spots_taken).toBe(1)
    const bookingId = roster.bookings[0]!.id

    const attendRes = await app.request(
      `/staff/bookings/${bookingId}/attend`,
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({}) },
      env,
    )
    expect(attendRes.status).toBe(200)
    expect(((await attendRes.json()) as { data: Schemas['Roster'] }).data.bookings[0]?.status).toBe('attended')
  })

  it('verifies and processes WorkOS webhook events idempotently', async () => {
    const { app, env, testDb } = setup()
    const payload = JSON.stringify({
      id: 'event_01TEST',
      event: 'user.created',
      created_at: '2026-12-14T03:59:00.000Z',
      data: {
        id: 'user_new_staff',
        email: 'newstaff@flowfokus.com',
        first_name: 'New',
        last_name: 'Staff',
      },
    })
    const signature = await signWorkosWebhook(payload, WEBHOOK_SECRET, NOW)

    const res = await app.request(
      '/webhooks/workos',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'WorkOS-Signature': signature },
        body: payload,
      },
      env,
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      data: { id: 'event_01TEST', event: 'user.created', status: 'processed', duplicate: false },
    })

    const createdUser = testDb.sqlite
      .query(`SELECT email FROM users WHERE workos_id = 'user_new_staff'`)
      .get() as { email: string } | null
    expect(createdUser?.email).toBe('newstaff@flowfokus.com')

    const dup = await app.request(
      '/webhooks/workos',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'WorkOS-Signature': signature },
        body: payload,
      },
      env,
    )
    expect(dup.status).toBe(200)
    expect(await dup.json()).toEqual({
      data: { id: 'event_01TEST', event: 'user.created', status: 'processed', duplicate: true },
    })
  })
})
