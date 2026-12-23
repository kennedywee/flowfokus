import type { Permission, Schemas } from '@flowfokus/api'
import type { Provider } from '@earendil-works/pi-ai/models'
import type { EnvBindings } from '../env.ts'
import { ORGANIZATION_HEADER } from '../gateway/claims.ts'
import { signInMembers } from './identity.ts'
import { CHAINSAW_ID, closeTestPlatforms, createTestPlatform, type TestPlatform } from './platform.ts'

export const NOW = new Date('2026-12-14T04:00:00.000Z')
export const NOW_ISO = NOW.toISOString()
export const DEMO_TOKEN = 'flowfokus-test-demo-token-123456'
export const LOCATION_ID = '00000000-0000-4000-8000-000000000003'
export const KENNEDY_ID = '00000000-0000-4000-8000-000000000004'
export const PROGRAM_ID = '00000000-0000-4000-8000-000000000006'
export const OCCURRENCE_ID = '00000000-0000-4000-8000-000000000008'
export const MEMBERSHIP_PRICE_ID = '00000000-0000-4000-8000-000000000012'
export const TICKET_PRICE_ID = '00000000-0000-4000-8000-000000000015'
export const MEMBER_ID = '00000000-0000-4000-8000-000000000041'

export interface ApiResult<T> {
  status: number
  data: T
  code: string | undefined
}

type Send = <T = unknown>(method: string, path: string, body?: unknown, key?: string) => Promise<ApiResult<T>>

export const testId = (n: number) => `00000000-0000-4000-9000-${n.toString().padStart(12, '0')}`

const openGyms: (() => void)[] = []

export function closeGyms(): void {
  while (openGyms.length > 0) openGyms.pop()?.()
  closeTestPlatforms()
}

export async function createGym(clock: { now: Date } = { now: NOW }, env: Partial<EnvBindings> = {}, model?: Provider) {
  const members = await signInMembers(NOW)
  openGyms.push(members.restore)
  const platform = createTestPlatform({
    now: () => clock.now,
    model,
    env: {
      ...members.env,
      FLOWFOKUS_DEMO_MODE: 'true',
      FLOWFOKUS_DEMO_TOKEN: DEMO_TOKEN,
      FLOWFOKUS_TEST_PAYMENTS: 'true',
      ...env,
    },
  })
  const { gym } = platform
  const staffHeaders = {
    Authorization: `Bearer ${DEMO_TOKEN}`,
    [ORGANIZATION_HEADER]: 'chainsaw',
    'Content-Type': 'application/json',
  }

  const sender =
    (loadHeaders: () => Promise<Record<string, string>>): Send =>
    async <T>(method: string, path: string, body?: unknown, key: string = crypto.randomUUID()) => {
      const headers = { ...(await loadHeaders()), 'Idempotency-Key': key }
      const response = await platform.app.request(
        path,
        { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
        platform.env,
      )
      const payload = (await response.json()) as { data: T; error?: { code: string } }
      return { status: response.status, data: payload.data, code: payload.error?.code }
    }

  return {
    ...platform,
    gym,
    clock,
    workosUsers: members.users,
    staffHeaders,
    count: (from: string) => (gym.query(`SELECT count(*) AS n FROM ${from}`).get() as { n: number }).n,
    staff: sender(() => Promise.resolve(staffHeaders)),
    staffWith: (permissions: Permission[]) =>
      sender(() => members.headers('user_kennedy', {}, { org_id: 'org_chainsaw', role: 'custom', permissions })),
    member: (n: number) => sender(() => members.headers(`user_racer_${n}`)),
  }
}

export type Gym = Awaited<ReturnType<typeof createGym>>

export function addMembers({ directory, gym }: Pick<TestPlatform, 'directory' | 'gym'>, count: number, linked = true) {
  return Array.from({ length: count }, (_, n) => {
    const id = testId(100 + n)
    const userId = testId(500 + n)
    directory
      .query('INSERT INTO users (id, workos_id, email, first_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, `user_racer_${n}`, `racer${n}@example.test`, `Racer ${n}`, NOW_ISO, NOW_ISO)
    gym
      .query(
        'INSERT INTO members (id, organization_id, user_id, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(id, CHAINSAW_ID, linked ? userId : null, `Racer ${n}`, `racer${n}@example.test`, NOW_ISO, NOW_ISO)
    return { id, userId }
  })
}

export async function recordSale({ staff }: Pick<Gym, 'staff'>, memberId = MEMBER_ID, priceId = MEMBERSHIP_PRICE_ID) {
  const sale = await staff<Schemas['Sale']>('POST', '/staff/sales', {
    member_id: memberId,
    location_id: LOCATION_ID,
    price_id: priceId,
  })
  if (sale.status !== 201) throw new Error(`The sale was refused: ${sale.code}`)
  return sale.data
}

export async function payInFull({ staff }: Pick<Gym, 'staff'>, sale: Schemas['Sale']) {
  const paid = await staff<Schemas['Sale']>('POST', `/staff/sales/${sale.id}/payments`, {
    amount_minor: sale.total_minor,
    method: 'cash',
  })
  if (paid.status !== 201) throw new Error(`The payment was refused: ${paid.code}`)
  return paid.data
}

export async function sellMembership(gym: Pick<Gym, 'staff' | 'gym'>, memberId = MEMBER_ID) {
  const sale = await payInFull(gym, await recordSale(gym, memberId))
  const fulfilled = await gym.staff<Schemas['Sale']>('POST', `/staff/sales/${sale.id}/fulfill`, {})
  if (fulfilled.status !== 201) throw new Error(`The delivery was refused: ${fulfilled.code}`)
  const { id } = gym.gym
    .query('SELECT id FROM entitlements WHERE member_id = ? AND revoked_at IS NULL LIMIT 1')
    .get(memberId) as { id: string }
  return { sale: fulfilled.data, entitlementId: id }
}
