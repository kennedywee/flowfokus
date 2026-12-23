import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import {
  addMembers,
  closeGyms,
  createGym,
  LOCATION_ID,
  MEMBER_ID,
  OCCURRENCE_ID,
  recordSale,
  testId,
  TICKET_PRICE_ID,
} from '../test/gym.ts'

afterEach(closeGyms)

describe('sales that must be refused', () => {
  it('sells no ticket online after the session starts', async () => {
    const gym = await createGym()
    addMembers(gym, 1)
    gym.gym.exec(
      `UPDATE occurrences SET starts_at = '2026-12-14T03:40:00.000Z', ends_at = '2026-12-14T04:40:00.000Z' WHERE id = '${OCCURRENCE_ID}'`,
    )
    const checkout = await gym.member(0)('POST', '/member/checkouts', {
      price_id: TICKET_PRICE_ID,
      occurrence_id: OCCURRENCE_ID,
    })
    expect(checkout).toMatchObject({ status: 422, code: 'occurrence_unavailable' })
    expect(gym.count('checkouts')).toBe(0)
  })

  it('refuses a ticket for a member who does not exist', async () => {
    const gym = await createGym()
    const sell = (attendee: string) =>
      gym.staff('POST', '/staff/sales', {
        member_id: MEMBER_ID,
        location_id: LOCATION_ID,
        price_id: TICKET_PRICE_ID,
        occurrence_id: OCCURRENCE_ID,
        attendees: [{ member_id: attendee }],
      })
    expect(await sell(testId(9999))).toMatchObject({ status: 422, code: 'attendees_invalid' })
    expect(gym.count('sales')).toBe(0)
    expect((await sell(MEMBER_ID)).status).toBe(201)
  })

  it.each([
    [null, 422],
    [10, 201],
  ])('sells two passes with a use limit of %p: %i', async (usageLimit, status) => {
    const gym = await createGym()
    const product = await gym.staff<Schemas['StaffProduct']>('POST', '/staff/products', {
      name: 'Pass',
      kind: 'pass',
      published: true,
      variants: [
        {
          name: 'Standard',
          benefits: [
            { kind: 'program_access', name: 'Classes', program_kind: 'group_class', usage_limit: usageLimit },
          ],
          price: { label: '30 days', amount_minor: 9000, duration_days: 30 },
        },
      ],
    })
    expect(product.status).toBe(201)
    const sale = await gym.staff('POST', '/staff/sales', {
      member_id: MEMBER_ID,
      location_id: LOCATION_ID,
      lines: [{ price_id: product.data.variants[0]!.prices[0]!.id, quantity: 2 }],
    })
    expect(sale.status).toBe(status)
  })

  it('skips a sale number that an older format already used', async () => {
    const gym = await createGym()
    const number = (settings: object) => gym.staff('PATCH', '/staff/organization', settings)
    await number({ sale_number_prefix: '#', sale_number_suffix: '0' })
    expect((await recordSale(gym)).number).toBe('#10010')
    expect((await number({ sale_number_suffix: '', next_sale_number: 10010 })).status).toBe(200)
    expect((await recordSale(gym)).number).toBe('#10011')
    expect((await recordSale(gym)).number).toBe('#10012')
  })
})
