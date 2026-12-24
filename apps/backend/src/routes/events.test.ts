import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { openLockers, startLockers } from '../test/apps.ts'
import {
  addMembers,
  closeGyms,
  createGym,
  KENNEDY_ID,
  LOCATION_ID,
  MEMBER_ID,
  MEMBERSHIP_PRICE_ID,
  NOW,
  NOW_ISO,
  OCCURRENCE_ID,
  payInFull,
  PROGRAM_ID,
  recordSale,
  sellMembership,
  TICKET_PRICE_ID,
} from '../test/gym.ts'
import { CHAINSAW_ID } from '../test/platform.ts'

afterEach(closeGyms)

interface EventRow {
  type: string
  subject_id: string
  actor_type: string
  actor_id: string | null
  group_id: string
  payload: Record<string, unknown>
}

async function openGym(clock = { now: NOW }) {
  const gym = await createGym(clock)
  let seen = 0
  const added = (): EventRow[] => {
    const rows = gym.gym.query('SELECT * FROM events WHERE sequence > ? ORDER BY sequence').all(seen) as (Omit<EventRow, 'payload'> & {
      sequence: number
      payload: string
    })[]
    seen = rows.at(-1)?.sequence ?? seen
    return rows.map((row) => ({ ...row, payload: JSON.parse(row.payload) as Record<string, unknown> }))
  }
  const { product_id: productId } = gym.gym
    .query('SELECT product_id FROM prices WHERE id = ?')
    .get(MEMBERSHIP_PRICE_ID) as { product_id: string }
  return { ...gym, added, productId }
}

type Gym = Awaited<ReturnType<typeof openGym>>

const typesOf = (events: EventRow[]) => events.map(({ type }) => type)
const groupsOf = (events: EventRow[]) => new Set(events.map(({ group_id }) => group_id)).size
const pay = (gym: Gym, saleId: string, amount_minor: number, key?: string) =>
  gym.staff<Schemas['Sale']>('POST', `/staff/sales/${saleId}/payments`, { amount_minor, method: 'cash', reference: 'secret-ref' }, key)
const book = (gym: Gym, member_id: string, entitlement_id: string) =>
  gym.staff('POST', '/staff/bookings', { member_id, occurrence_id: OCCURRENCE_ID, entitlement_id })
const buyTicket = (gym: Gym, attendees: object[] = [{ self: true }]) =>
  gym.member(0)<Schemas['Checkout']>('POST', '/member/checkouts', {
    price_id: TICKET_PRICE_ID,
    occurrence_id: OCCURRENCE_ID,
    quantity: attendees.length,
    attendees,
  })

describe('events of a sale', () => {
  it('records the sale once, also when the request is sent again', async () => {
    const gym = await openGym()
    const body = { member_id: MEMBER_ID, location_id: LOCATION_ID, price_id: MEMBERSHIP_PRICE_ID }
    const { data: sale } = await gym.staff<Schemas['Sale']>('POST', '/staff/sales', body, 'sale-one')
    await gym.staff('POST', '/staff/sales', body, 'sale-one')
    expect(gym.added()).toMatchObject([
      {
        type: 'sale.created',
        subject_id: sale.id,
        actor_type: 'staff',
        actor_id: KENNEDY_ID,
        payload: { member_id: MEMBER_ID, total_minor: sale.total_minor, currency: sale.currency, product_ids: [gym.productId] },
      },
    ])
  })

  it('records a part payment alone, and the last payment with the paid sale', async () => {
    const gym = await openGym()
    const sale = await recordSale(gym)
    gym.added()
    expect((await pay(gym, sale.id, 100, 'payment-one')).status).toBe(201)
    expect((await pay(gym, sale.id, 100, 'payment-one')).status).toBe(200)
    const part = gym.added()
    expect(part).toMatchObject([
      { type: 'payment.created', payload: { sale_id: sale.id, member_id: MEMBER_ID, amount_minor: 100, currency: sale.currency, payment_method: 'cash' } },
    ])
    await pay(gym, sale.id, sale.total_minor - 100)
    const last = gym.added()
    expect(typesOf(last)).toEqual(['payment.created', 'sale.paid'])
    expect(groupsOf(last)).toBe(1)
    expect(groupsOf([...part, ...last])).toBe(2)
  })

  it('records a free sale and a free renewal as paid without a payment', async () => {
    const gym = await openGym()
    await sellMembership(gym)
    gym.gym.exec('UPDATE prices SET amount_minor = 0; UPDATE sale_line_items SET total_minor = 0')
    gym.added()
    await recordSale(gym)
    const sold = gym.added()
    expect(typesOf(sold)).toEqual(['sale.created', 'sale.paid'])
    expect(groupsOf(sold)).toBe(1)
    const renewed = await gym.staff('POST', `/staff/members/${MEMBER_ID}/renewals`, { location_id: LOCATION_ID })
    expect(renewed.status).toBe(201)
    expect(typesOf(gym.added())).toEqual(['sale.created', 'sale.paid'])
  })

  it('records a partial refund alone, and the refund that completes it with the refunded sale', async () => {
    const gym = await openGym()
    const sale = await payInFull(gym, await recordSale(gym))
    const payment_id = sale.payments[0]!.id
    const refund = (amount_minor: number) =>
      gym.staff('POST', `/staff/sales/${sale.id}/refunds`, { payment_id, amount_minor, reason: 'secret-reason' })
    gym.added()
    await refund(100)
    expect(gym.added()).toMatchObject([
      { type: 'refund.created', payload: { sale_id: sale.id, payment_id, member_id: MEMBER_ID, amount_minor: 100, currency: sale.currency } },
    ])
    await refund(sale.total_minor - 100)
    expect(gym.added()).toMatchObject([
      { type: 'refund.created' },
      { type: 'sale.refunded', subject_id: sale.id, payload: { member_id: MEMBER_ID, refunded_minor: sale.total_minor, currency: sale.currency } },
    ])
  })

  it('records a void once', async () => {
    const gym = await openGym()
    const sale = await recordSale(gym)
    gym.added()
    await gym.staff('POST', `/staff/sales/${sale.id}/void`, { reason: 'secret-reason' })
    await gym.staff('POST', `/staff/sales/${sale.id}/void`, { reason: 'secret-reason' })
    expect(gym.added()).toMatchObject([
      { type: 'sale.voided', subject_id: sale.id, payload: { member_id: MEMBER_ID, total_minor: sale.total_minor, currency: sale.currency } },
    ])
  })

  it('records nothing when the save fails, and saves nothing when the event fails', async () => {
    const consoleError = spyOn(console, 'error').mockImplementation(() => undefined)
    const gym = await openGym()
    const sale = await recordSale(gym)
    gym.added()
    expect((await pay(gym, sale.id, sale.total_minor + 1)).status).toBe(422)
    expect(gym.added()).toEqual([])
    gym.gym.exec("CREATE TRIGGER no_paid BEFORE INSERT ON events WHEN new.type = 'sale.paid' BEGIN SELECT RAISE(ABORT, 'broken'); END")
    expect((await pay(gym, sale.id, sale.total_minor)).status).toBe(500)
    expect(gym.added()).toEqual([])
    expect(gym.count('payments')).toBe(0)
    consoleError.mockRestore()
  })
})

describe('events of a booking', () => {
  it('records nothing for a held spot, and everything in one group when the ticket is paid', async () => {
    const gym = await openGym()
    const [buyer] = addMembers(gym, 1)
    const { data: checkout } = await buyTicket(gym, [{ self: true }, { guest_name: 'Secret Guest', guest_email: 'secret@example.test' }])
    expect(gym.added()).toEqual([])
    const payTest = () => gym.member(0)('POST', `/member/checkouts/${checkout.id}/test_payment`)
    expect((await payTest()).status).toBe(200)
    expect((await payTest()).status).toBe(200)
    const events = gym.added()
    expect(typesOf(events)).toEqual(['sale.created', 'payment.created', 'sale.paid', 'booking.confirmed', 'booking.confirmed'])
    expect(groupsOf(events)).toBe(1)
    expect(events.every(({ actor_type, actor_id }) => actor_type === 'member' && actor_id === buyer!.id)).toBe(true)
    const facts = { sale_id: events[0]!.subject_id, program_id: PROGRAM_ID, occurrence_id: OCCURRENCE_ID, starts_at: expect.any(String) }
    const booked = events.slice(3).map(({ payload }) => payload)
    expect(booked).toContainEqual({ ...facts, member_id: buyer!.id })
    expect(booked).toContainEqual(facts)
  })

  it('records nothing when a held spot is given back', async () => {
    const gym = await openGym()
    addMembers(gym, 1)
    const { data: checkout } = await buyTicket(gym)
    expect((await gym.member(0)('POST', `/member/checkouts/${checkout.id}/cancel`)).status).toBe(200)
    expect(gym.added()).toEqual([])
  })

  it('names the member who books and cancels', async () => {
    const gym = await openGym()
    const [racer] = addMembers(gym, 1)
    const { entitlementId } = await sellMembership(gym, racer!.id)
    gym.added()
    const booked = await gym.member(0)<{ id: string }>('POST', '/member/bookings', { occurrence_id: OCCURRENCE_ID, entitlement_id: entitlementId })
    expect(booked.status).toBe(201)
    expect((await gym.member(0)('POST', `/member/bookings/${booked.data.id}/cancel`)).status).toBe(200)
    const events = gym.added()
    const actor = { actor_type: 'member', actor_id: racer!.id, subject_id: booked.data.id }
    expect(events).toMatchObject([{ type: 'booking.confirmed', ...actor }, { type: 'booking.cancelled', ...actor }])
    expect(events[0]!.payload).not.toHaveProperty('sale_id')
  })

  it('records one cancellation for each confirmed booking of a cancelled session', async () => {
    const gym = await openGym()
    const racers = addMembers(gym, 3)
    for (const { id } of racers.slice(1)) await book(gym, id, (await sellMembership(gym, id)).entitlementId)
    await buyTicket(gym)
    gym.added()
    expect((await gym.staff('POST', `/staff/occurrences/${OCCURRENCE_ID}/cancel`, { reason: 'secret-reason' })).status).toBe(200)
    const events = gym.added()
    expect(typesOf(events)).toEqual(['booking.cancelled', 'booking.cancelled'])
    expect(new Set(events.map(({ payload }) => payload.member_id))).toEqual(new Set(racers.slice(1).map(({ id }) => id)))
    expect(groupsOf(events)).toBe(1)
  })

  it('records the bookings that a revoked sale cancels', async () => {
    const gym = await openGym()
    const { sale, entitlementId } = await sellMembership(gym)
    await book(gym, MEMBER_ID, entitlementId)
    gym.added()
    expect((await gym.staff('POST', `/staff/sales/${sale.id}/revoke`, { reason: 'secret-reason' })).status).toBe(200)
    expect(typesOf(gym.added())).toEqual(['booking.cancelled'])
  })
})

const REQUEST: Schemas['AppObject'] = {
  type: 'request',
  name: 'Request',
  fields: [
    { id: 'name', label: 'Name', kind: 'text', required: true, options: [] },
    { id: 'status', label: 'Status', kind: 'choice', required: true, options: ['New', 'Seen', 'Done'] },
  ],
  rules: [{ kind: 'unique', field: 'name' }],
  actions: [
    { id: 'see', label: 'See', when: { field: 'status', value: 'New' }, asks: [], sets: [{ field: 'status', value: 'Seen' }] },
    { id: 'finish', label: 'Finish', asks: [], sets: [{ field: 'status', value: 'Done' }] },
  ],
}

async function openRequests(automations: Schemas['AppAutomation'][]) {
  const gym = await openGym()
  const { path, manifest, detail } = await startLockers(gym)
  const draft = { ...manifest, objects: [{ ...REQUEST, automations }], pages: [], member_panels: [], site_pages: [] }
  const saved = await gym.staff<Schemas['AppDetail']>('PUT', `${path}/draft`, { revision: 1, manifest: draft })
  expect(saved.status).toBe(200)
  expect((await gym.staff('POST', `${path}/apply`, { revision: saved.data.app.revision })).status).toBe(200)
  const { id: objectId } = gym.gym.query("SELECT id FROM metaobject_definitions WHERE type = 'request'").get() as { id: string }
  const entries = `/staff/objects/${objectId}/entries`
  const add = (name: string, status = 'New') => gym.staff<Schemas['ObjectEntry']>('POST', entries, { values: { name, status } })
  gym.added()
  return { ...gym, entries, add, object: { metaobject_id: objectId, metaobject_type: 'request', app_id: detail.app.id } }
}

describe('events of an entry', () => {
  it('records what staff do, with the changed fields and without their values', async () => {
    const gym = await openRequests([])
    const { data: entry } = await gym.add('secret-name')
    const path = `${gym.entries}/${entry.id}`
    await gym.staff('PATCH', path, { handle: 'other' })
    await gym.staff('PATCH', path, { values: { name: 'secret-other', status: 'New' } })
    await gym.staff('POST', `${path}/actions/see`, {})
    await gym.staff('POST', `${path}/archive`)
    const by = { subject_id: entry.id, actor_type: 'staff', actor_id: KENNEDY_ID }
    expect(gym.added()).toMatchObject([
      { type: 'entry.created', ...by, payload: gym.object },
      { type: 'entry.updated', ...by, payload: { ...gym.object, changed_fields: ['name'] } },
      { type: 'entry.updated', ...by, payload: { ...gym.object, changed_fields: ['status'] } },
      { type: 'entry.archived', ...by, payload: gym.object },
    ])
  })

  it('names the member who sends a request or runs an action', async () => {
    const gym = await openGym()
    const { path, manifest } = await openLockers(gym)
    const own_entries: Schemas['AppSitePage']['own_entries'] = {
      member_field: 'member',
      columns: ['number'],
      actions: ['release'],
      request: { label: 'Request', asks: ['number'], sets: [{ field: 'status', value: 'Rented' }] },
    }
    const site_pages = [{ slug: 'lockers', title: 'Lockers', object_type: 'locker', columns: ['status'], own_entries }]
    const saved = await gym.staff<Schemas['AppDetail']>('PUT', `${path}/draft`, { revision: 2, manifest: { ...manifest, site_pages } })
    expect(saved.status).toBe(200)
    expect((await gym.staff('POST', `${path}/apply`, { revision: saved.data.app.revision })).status).toBe(200)
    const [sender] = addMembers(gym, 1)
    gym.added()
    const entries = '/member/pages/locker-rentals/lockers/entries'
    const sent = await gym.member(0)<Schemas['MemberPage']>('POST', entries, { values: { number: 'secret-number' } })
    expect(sent.status).toBe(201)
    const by = { subject_id: sent.data.entries[0]!.id, actor_type: 'member', actor_id: sender!.id }
    expect(gym.added()).toMatchObject([{ type: 'entry.created', ...by }])
    expect((await gym.member(0)('POST', `${entries}/${by.subject_id}/actions/release`, {})).status).toBe(200)
    const released = gym.added()
    expect(released).toMatchObject([{ type: 'entry.updated', ...by }])
    expect(released[0]!.payload.changed_fields).toContain('status')
    expect(JSON.stringify(released)).not.toContain('secret-number')
  })

  it('records nothing when a rule refuses the change', async () => {
    const gym = await openRequests([])
    await gym.add('A')
    const { data: other } = await gym.add('B')
    gym.added()
    expect((await gym.add('A')).status).toBe(422)
    expect((await gym.staff('PATCH', `${gym.entries}/${other.id}`, { values: { name: 'A', status: 'New' } })).status).toBe(422)
    expect(gym.added()).toEqual([])
  })

  it('names the automation that changes an entry, and starts no other automation', async () => {
    const gym = await openRequests([
      { id: 'see_new', start: { kind: 'added' }, action: 'see' },
      { id: 'finish_changed', start: { kind: 'changed' }, action: 'finish' },
    ])
    const { data: entry } = await gym.add('A')
    expect(entry.values.status).toBe('Seen')
    const events = gym.added()
    expect(events).toMatchObject([
      { type: 'entry.created', actor_type: 'staff' },
      { type: 'entry.updated', actor_type: 'automation', actor_id: 'see_new', payload: { changed_fields: ['status'] } },
    ])
    expect(groupsOf(events)).toBe(1)
  })

  it('keeps the events of a payment when the automation that it starts fails', async () => {
    const adds: Schemas['AppFill'][] = [{ field: 'name', from: 'member_name' }, { field: 'status', value: 'New' }]
    const gym = await openRequests([{ id: 'paid', start: { kind: 'sale.paid' }, adds }])
    await payInFull(gym, await recordSale(gym))
    expect(gym.added()).toMatchObject([
      { type: 'sale.created' },
      { type: 'payment.created' },
      { type: 'sale.paid' },
      { type: 'entry.created', actor_type: 'automation', actor_id: 'paid' },
    ])
    await payInFull(gym, await recordSale(gym))
    expect(typesOf(gym.added())).toEqual(['sale.created', 'payment.created', 'sale.paid'])
    expect(gym.count("automation_runs WHERE status = 'failed'")).toBe(1)
  })
})

describe('what events keep', () => {
  it('holds no names, emails, references, or reasons', async () => {
    const gym = await openGym()
    addMembers(gym, 1)
    const { data: checkout } = await buyTicket(gym, [{ self: true }, { guest_name: 'Secret Guest', guest_email: 'secret@example.test' }])
    await gym.member(0)('POST', `/member/checkouts/${checkout.id}/test_payment`)
    const sale = await recordSale(gym)
    const { data: paid } = await pay(gym, sale.id, sale.total_minor)
    await gym.staff('POST', `/staff/sales/${sale.id}/refunds`, { payment_id: paid.payments[0]!.id, amount_minor: sale.total_minor, reason: 'secret-reason' })
    await gym.staff('POST', `/staff/sales/${sale.id}/void`, { reason: 'secret-reason' })
    await gym.staff('POST', `/staff/occurrences/${OCCURRENCE_ID}/cancel`, { reason: 'secret-reason' })
    const events = gym.added()
    expect(new Set(typesOf(events))).toEqual(
      new Set(['sale.created', 'payment.created', 'sale.paid', 'refund.created', 'sale.refunded', 'sale.voided', 'booking.confirmed', 'booking.cancelled']),
    )
    expect(JSON.stringify(events)).not.toMatch(/secret|racer|@/i)
  })

  it('deletes events older than 90 days, and only those', async () => {
    const day = 86_400_000
    const gym = await openGym({ now: NOW })
    const { server, alarm } = gym.organization(CHAINSAW_ID)
    const times = () => (gym.gym.query('SELECT occurred_at AS at FROM events ORDER BY sequence').all() as { at: string }[]).map(({ at }) => at)
    const wake = async (days: number) => {
      gym.clock.now = new Date(NOW.getTime() + days * day)
      await server.alarm()
    }
    await recordSale(gym)
    expect(alarm()).toBe(NOW.getTime() + 91 * day)
    gym.clock.now = new Date(NOW.getTime() + day)
    await recordSale(gym)
    await wake(90)
    expect(times()).toHaveLength(2)
    expect(times()[0]).toBe(NOW_ISO)
    await wake(91)
    expect(times()).toEqual([new Date(NOW.getTime() + day).toISOString()])
    await wake(92)
    expect(times()).toEqual([])
    expect(gym.count("scheduled_jobs WHERE kind = 'delete_old_events'")).toBe(0)
    expect(gym.count('sales')).toBeGreaterThanOrEqual(2)
  })

  it('starts a cleanup that gave up again with the next event', async () => {
    const gym = await openGym()
    await recordSale(gym)
    gym.gym.exec("UPDATE scheduled_jobs SET attempts = 8, failed_at = run_at WHERE kind = 'delete_old_events'")
    await recordSale(gym)
    expect(gym.count("scheduled_jobs WHERE kind = 'delete_old_events' AND failed_at IS NULL AND attempts = 0")).toBe(1)
  })
})
