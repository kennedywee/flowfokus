import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { ORGANIZATION_HEADER } from '../gateway/claims.ts'
import { closeTestPlatforms, createTestPlatform } from '../test/platform.ts'

const NOW = new Date('2026-12-14T04:00:00.000Z')
const DEMO_TOKEN = 'flowfokus-test-demo-token-123456'
const LOCATION_ID = '00000000-0000-4000-8000-000000000003'
const MEMBER_ID = '00000000-0000-4000-8000-000000000041'
const MEMBERSHIP_PRICE_ID = '00000000-0000-4000-8000-000000000012'

const ENV = {
  FLOWFOKUS_DEMO_MODE: 'true',
  FLOWFOKUS_DEMO_TOKEN: DEMO_TOKEN,
  FLOWFOKUS_TEST_PAYMENTS: 'true',
  WORKER_SECRET: 'test-worker-secret-123456',
}

function staffHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: `Bearer ${DEMO_TOKEN}`,
    [ORGANIZATION_HEADER]: 'chainsaw',
    'Content-Type': 'application/json',
    ...extra,
  }
}

describe('sales guards, scheduling, and tenant isolation', () => {
  function setup() {
    return createTestPlatform({ now: () => NOW, env: ENV })
  }

  afterEach(() => {
    closeTestPlatforms()
  })

  it('rejects idempotency conflicts and enforces payment, refund, void, and revoke guards', async () => {
    const { app, env } = setup()

    const createSale = await app.request(
      '/staff/sales',
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'idem-conflict-1' }),
        body: JSON.stringify({ member_id: MEMBER_ID, location_id: LOCATION_ID, price_id: MEMBERSHIP_PRICE_ID }),
      },
      env,
    )
    expect(createSale.status).toBe(201)
    const sale = ((await createSale.json()) as { data: Schemas['Sale'] }).data

    const conflict = await app.request(
      '/staff/sales',
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'idem-conflict-1' }),
        body: JSON.stringify({
          member_id: MEMBER_ID,
          location_id: LOCATION_ID,
          price_id: '00000000-0000-4000-8000-000000000009',
        }),
      },
      env,
    )
    expect(conflict.status).toBe(409)
    expect(((await conflict.json()) as { error: { code: string } }).error.code).toBe('idempotency_key_reused')

    const overpay = await app.request(
      `/staff/sales/${sale.id}/payments`,
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'overpay-1' }),
        body: JSON.stringify({ amount_minor: sale.total_minor + 1, method: 'cash' }),
      },
      env,
    )
    expect(overpay.status).toBe(422)
    expect(((await overpay.json()) as { error: { code: string } }).error.code).toBe('overpayment')

    const revokeUnfulfilled = await app.request(
      `/staff/sales/${sale.id}/revoke`,
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({ reason: 'Too early' }) },
      env,
    )
    expect(revokeUnfulfilled.status).toBe(422)
    expect(((await revokeUnfulfilled.json()) as { error: { code: string } }).error.code).toBe('sale_not_delivered')

    const unpaidFulfill = await app.request(
      `/staff/sales/${sale.id}/fulfill`,
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({}) },
      env,
    )
    expect(unpaidFulfill.status).toBe(422)
    expect(((await unpaidFulfill.json()) as { error: { code: string } }).error.code).toBe('sale_not_paid')

    const earlyFulfill = await app.request(
      `/staff/sales/${sale.id}/fulfill`,
      {
        method: 'POST',
        headers: staffHeaders(),
        body: JSON.stringify({ early_reason: 'Trusted regular' }),
      },
      env,
    )
    expect(earlyFulfill.status).toBe(201)
    const fulfilledSale = ((await earlyFulfill.json()) as { data: Schemas['Sale'] }).data
    expect(fulfilledSale.fulfillment?.early_reason).toBe('Trusted regular')

    const voidFulfilled = await app.request(
      `/staff/sales/${sale.id}/void`,
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({ reason: 'Cannot void' }) },
      env,
    )
    expect(voidFulfilled.status).toBe(422)
    expect(((await voidFulfilled.json()) as { error: { code: string } }).error.code).toBe('sale_not_voidable')

    const pay = await app.request(
      `/staff/sales/${sale.id}/payments`,
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'pay-exact-1' }),
        body: JSON.stringify({ amount_minor: sale.total_minor, method: 'bank_transfer', reference: 'TX-99' }),
      },
      env,
    )
    expect(pay.status).toBe(201)
    const paidSale = ((await pay.json()) as { data: Schemas['Sale'] }).data
    const paymentId = paidSale.payments[0]!.id

    const excessRefund = await app.request(
      `/staff/sales/${sale.id}/refunds`,
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'refund-too-big' }),
        body: JSON.stringify({ payment_id: paymentId, amount_minor: sale.total_minor + 1, reason: 'Too much' }),
      },
      env,
    )
    expect(excessRefund.status).toBe(422)
    expect(((await excessRefund.json()) as { error: { code: string } }).error.code).toBe('refund_exceeds_payment')

    const revoke = await app.request(
      `/staff/sales/${sale.id}/revoke`,
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({ reason: 'Chargeback' }) },
      env,
    )
    expect(revoke.status).toBe(200)
    const revokedSale = ((await revoke.json()) as { data: Schemas['Sale'] }).data
    expect(revokedSale.fulfillment?.revoked_at).not.toBeNull()
    expect(revokedSale.fulfillment?.revoke_reason).toBe('Chargeback')
  })

  it('schedules 26 weeks of weekday times in one request', async () => {
    const { app, env } = setup()

    const progRes = await app.request(
      '/staff/programs',
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'bulk-prog-1' }),
        body: JSON.stringify({
          name: 'Daily Mobility',
          kind: 'group_class',
          location_id: LOCATION_ID,
          capacity: 12,
          duration_minutes: 45,
        }),
      },
      env,
    )
    expect(progRes.status).toBe(201)
    const program = ((await progRes.json()) as { data: Schemas['ProgramDetail'] }).data

    const publishWithoutTicket = await app.request(
      `/staff/programs/${program.id}`,
      { method: 'PATCH', headers: staffHeaders(), body: JSON.stringify({ published: true }) },
      env,
    )
    expect(publishWithoutTicket.status).toBe(422)

    const schedRes = await app.request(
      `/staff/programs/${program.id}/occurrences`,
      {
        method: 'POST',
        headers: staffHeaders(),
        body: JSON.stringify({ date: '2026-12-15', time: '09:00', weeks: 26, weekdays: [1, 2, 3, 4, 5] }),
      },
      env,
    )
    expect(schedRes.status).toBe(201)
    const detail = ((await schedRes.json()) as { data: Schemas['ProgramDetail'] }).data
    expect(detail.occurrences).toHaveLength(130)
  })

  it('enforces catalog variant archiving, feature/labs toggles, and tenant isolation', async () => {
    const { app, env, directory, organization } = setup()

    const productsRes = await app.request('/staff/products', { headers: staffHeaders() }, env)
    const products = ((await productsRes.json()) as { data: Schemas['StaffProduct'][] }).data
    const onlyVariantId = products[0]!.variants[0]!.id

    const archiveLast = await app.request(
      `/staff/variants/${onlyVariantId}/archive`,
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({}) },
      env,
    )
    expect(archiveLast.status).toBe(422)
    expect(((await archiveLast.json()) as { error: { code: string } }).error.code).toBe('last_variant')

    const toggleLabs = await app.request(
      '/staff/labs/gym_site',
      { method: 'PATCH', headers: staffHeaders(), body: JSON.stringify({ enabled: false }) },
      env,
    )
    expect(toggleLabs.status).toBe(404)

    directory.exec(`
      INSERT INTO organizations (id, workos_id, name, slug, timezone, currency, published, created_at, updated_at)
      VALUES ('00000000-0000-4000-8000-000000000999', 'org_other', 'Other Gym', 'other', 'UTC', 'USD', 1, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
    `)
    organization('00000000-0000-4000-8000-000000000999').sqlite.exec(`
      INSERT INTO members (id, organization_id, name, email, created_at, updated_at)
      VALUES ('00000000-0000-4000-8000-000000000998', '00000000-0000-4000-8000-000000000999', 'Other Member', 'other@example.test', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
    `)

    const wrongOrgHeader = await app.request(
      '/staff/organization',
      { headers: staffHeaders({ [ORGANIZATION_HEADER]: 'other' }) },
      env,
    )
    expect(wrongOrgHeader.status).toBe(403)

    const crossTenantMember = await app.request(
      '/staff/members/00000000-0000-4000-8000-000000000998',
      { headers: staffHeaders() },
      env,
    )
    expect(crossTenantMember.status).toBe(404)
  })
})
