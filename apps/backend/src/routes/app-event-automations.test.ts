import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { startLockers } from '../test/apps.ts'
import {
  addMembers,
  closeGyms,
  createGym,
  LOCATION_ID,
  MEMBER_ID,
  MEMBERSHIP_PRICE_ID,
  OCCURRENCE_ID,
  payInFull,
  PROGRAM_ID,
  recordSale,
  sellMembership,
  testId,
  TICKET_PRICE_ID,
} from '../test/gym.ts'

afterEach(closeGyms)

type Automation = Schemas['AppAutomation']
type AppObject = Schemas['AppObject']
type Detail = Schemas['AppDetail']
type Entry = Schemas['ObjectEntry']

const field = (id: string, kind: Schemas['AppField']['kind'], extra: Partial<Schemas['AppField']> = {}): Schemas['AppField'] => ({
  id,
  label: id.charAt(0).toUpperCase() + id.slice(1),
  kind,
  required: false,
  options: [],
  ...extra,
})

const INTAKE: AppObject = {
  type: 'intake',
  name: 'Intake',
  fields: [
    field('name', 'text', { required: true }),
    field('status', 'choice', { required: true, options: ['New', 'Done', 'Stopped'] }),
    field('member', 'reference', { reference_target: 'member' }),
    field('program', 'reference', { reference_target: 'program' }),
    field('sale', 'reference', { reference_target: 'sale' }),
    field('session', 'date'),
    field('seen', 'date'),
  ],
  actions: [
    { id: 'stop', label: 'Stop', when: { field: 'status', value: 'New' }, asks: [], sets: [{ field: 'status', value: 'Stopped' }] },
  ],
}

const NEW: Schemas['AppFill'][] = [
  { field: 'name', from: 'member_name' },
  { field: 'status', value: 'New' },
  { field: 'member', from: 'member' },
]
const ON_BOOKED: Automation = {
  id: 'intake',
  start: { kind: 'booking.confirmed' },
  adds: [...NEW, { field: 'program', from: 'program' }, { field: 'session', from: 'session_date' }, { field: 'seen', value: 'today' }],
}
const ON_PAID: Automation = { id: 'paid', start: { kind: 'sale.paid' }, adds: [...NEW, { field: 'sale', from: 'sale' }] }
const ON_CANCELLED: Automation = { id: 'stop', start: { kind: 'booking.cancelled' }, action: 'stop', match: 'member' }

async function openGym(automations: Automation[], change: Partial<AppObject> = {}) {
  const gym = await createGym()
  gym.directory.exec("UPDATE organizations SET timezone = 'Asia/Kuala_Lumpur'")
  const { path, manifest } = await startLockers(gym)
  const draft = { ...manifest, objects: [{ ...INTAKE, ...change, automations }], pages: [], member_panels: [], site_pages: [] }
  const save = await gym.staff<Detail>('PUT', `${path}/draft`, { revision: 1, manifest: draft })
  expect(save.status).toBe(200)
  expect((await gym.staff('POST', `${path}/apply`, { revision: save.data.app.revision })).status).toBe(200)
  const { id: objectId } = gym.gym.query("SELECT id FROM metaobject_definitions WHERE type = 'intake'").get() as { id: string }
  const entriesPath = `/staff/objects/${objectId}/entries`
  const entries = async () => (await gym.staff<Entry[]>('GET', entriesPath)).data
  const add = async (values: Schemas['FormValues']) => (await gym.staff<Entry>('POST', entriesPath, { values })).data
  const runs = async () => (await gym.staff<Schemas['AppRun'][]>('GET', `${path}/runs`)).data
  const book = async (memberId: string, occurrenceId = OCCURRENCE_ID) => {
    const { entitlementId } = await sellMembership(gym, memberId)
    const booked = await gym.staff<Schemas['Roster']>('POST', '/staff/bookings', {
      member_id: memberId,
      occurrence_id: occurrenceId,
      entitlement_id: entitlementId,
    })
    expect(booked.status).toBe(201)
    return (gym.gym.query('SELECT id FROM bookings WHERE member_id = ? AND cancelled_at IS NULL AND occurrence_id = ?').get(memberId, occurrenceId) as { id: string }).id
  }
  const cancel = (id: string) => gym.staff('POST', `/staff/bookings/${id}/cancel`, { reason: 'Sick' })
  const addSession = (n: number) => {
    const id = testId(900 + n)
    gym.gym.exec(`CREATE TEMP TABLE next_session AS SELECT * FROM occurrences WHERE id = '${OCCURRENCE_ID}';
      UPDATE next_session SET id = '${id}', starts_at = '2026-12-2${n}T16:30:00.000Z', ends_at = '2026-12-2${n}T17:30:00.000Z';
      INSERT INTO occurrences SELECT * FROM next_session; DROP TABLE next_session`)
    return id
  }
  return { ...gym, path, entries, add, runs, book, cancel, addSession }
}

const nameOf = (gym: Awaited<ReturnType<typeof openGym>>, id = MEMBER_ID) =>
  (gym.gym.query('SELECT name FROM members WHERE id = ?').get(id) as { name: string }).name

describe('an automation that a booking starts', () => {
  it('adds an entry with the facts of the booking, in the time zone of the business', async () => {
    const gym = await openGym([ON_BOOKED])
    await gym.book(MEMBER_ID, gym.addSession(0))
    const name = nameOf(gym)
    expect(await gym.entries()).toMatchObject([
      {
        display_name: name,
        values: { name, status: 'New', member: MEMBER_ID, program: PROGRAM_ID, session: '2026-12-21', seen: '2026-12-14' },
      },
    ])
    expect(await gym.runs()).toMatchObject([
      { automation: 'Add an entry when a booking is made', object_name: 'Intake', entry_name: name, error: null },
    ])
  })

  it('counts a first booking once, also after it was cancelled', async () => {
    const gym = await openGym([{ ...ON_BOOKED, start: { kind: 'booking.confirmed', first: true } }])
    await gym.cancel(await gym.book(MEMBER_ID))
    await gym.book(MEMBER_ID)
    await gym.book(MEMBER_ID, gym.addSession(0))
    expect(await gym.entries()).toHaveLength(1)
  })

  it('starts only for the chosen programs', async () => {
    const gym = await openGym([{ ...ON_BOOKED, start: { kind: 'booking.confirmed', programs: [PROGRAM_ID] } }])
    const other = gym.addSession(0)
    const programId = testId(800)
    gym.gym.exec(`CREATE TEMP TABLE p AS SELECT * FROM programs WHERE id = '${PROGRAM_ID}'; UPDATE p SET id = '${programId}', name = 'Other';
      INSERT INTO programs SELECT * FROM p; DROP TABLE p; UPDATE occurrences SET program_id = '${programId}' WHERE id = '${other}'`)
    const { entitlementId } = await sellMembership(gym)
    gym.gym.exec("UPDATE entitlements SET program_ids = '[]', program_kind = NULL")
    const send = (occurrence_id: string) => gym.staff('POST', '/staff/bookings', { member_id: MEMBER_ID, occurrence_id, entitlement_id: entitlementId })
    expect((await send(other)).status).toBe(201)
    expect(await gym.entries()).toHaveLength(0)
    expect((await send(OCCURRENCE_ID)).status).toBe(201)
    expect(await gym.entries()).toHaveLength(1)
  })

  it('starts when an online ticket is paid, for each member, and not for a guest or a held spot', async () => {
    const gym = await openGym([ON_BOOKED, ON_PAID])
    const [buyer] = addMembers(gym, 1)
    const checkout = await gym.member(0)<Schemas['Checkout']>('POST', '/member/checkouts', {
      price_id: TICKET_PRICE_ID,
      occurrence_id: OCCURRENCE_ID,
      quantity: 2,
      attendees: [{ self: true }, { guest_name: 'Guest' }],
    })
    expect(checkout.status).toBe(201)
    expect(await gym.entries()).toHaveLength(0)
    const pay = () => gym.member(0)('POST', `/member/checkouts/${checkout.data.id}/test_payment`)
    expect((await pay()).status).toBe(200)
    expect((await pay()).status).toBe(200)
    const entries = await gym.entries()
    expect(entries.map(({ values }) => values.member)).toEqual([buyer!.id, buyer!.id])
    expect(entries.filter(({ values }) => values.sale)).toHaveLength(1)
  })

  it('does not start for a checkout that ends without payment', async () => {
    const gym = await openGym([ON_CANCELLED])
    const [buyer] = addMembers(gym, 1)
    await gym.add({ name: 'A', status: 'New', member: buyer!.id })
    const { data } = await gym.member(0)<Schemas['Checkout']>('POST', '/member/checkouts', { price_id: TICKET_PRICE_ID, occurrence_id: OCCURRENCE_ID, quantity: 1 })
    expect((await gym.member(0)('POST', `/member/checkouts/${data.id}/cancel`)).status).toBe(200)
    expect((await gym.entries())[0]!.values.status).toBe('New')
  })

  it('does not start another automation', async () => {
    const gym = await openGym([ON_BOOKED, { id: 'loop', start: { kind: 'added' }, action: 'stop' }])
    await gym.book(MEMBER_ID)
    expect((await gym.entries())[0]!.values.status).toBe('New')
  })
})

describe('an automation that a cancellation starts', () => {
  const OTHER = { name: 'Other', status: 'New', member: testId(100) }

  it('changes the entries of the member, but not one that was added for another booking', async () => {
    const gym = await openGym([ON_BOOKED, ON_CANCELLED])
    addMembers(gym, 1)
    const first = await gym.book(MEMBER_ID, gym.addSession(3))
    await gym.book(MEMBER_ID, gym.addSession(0))
    await gym.add({ name: 'By hand', status: 'New', member: MEMBER_ID })
    await gym.add(OTHER)
    expect((await gym.cancel(first)).status).toBe(200)
    const status = (await gym.entries()).map(({ display_name, values }) => [display_name === nameOf(gym) ? values.session : display_name, values.status])
    expect(Object.fromEntries(status)).toEqual({ '2026-12-21': 'New', '2026-12-24': 'Stopped', 'By hand': 'Stopped', Other: 'New' })
    expect((await gym.runs()).filter(({ automation }) => automation === 'Stop when a booking is cancelled')).toHaveLength(2)
  })

  it('starts once for each booking of a cancelled session, and for revoked access', async () => {
    const gym = await openGym([{ ...ON_CANCELLED, action: undefined, match: undefined, adds: NEW } as Automation])
    const [racer] = addMembers(gym, 1)
    const later = gym.addSession(0)
    await gym.book(MEMBER_ID)
    await gym.book(racer!.id)
    expect((await gym.staff('POST', `/staff/occurrences/${OCCURRENCE_ID}/cancel`, { reason: 'Storm' })).status).toBe(200)
    expect(new Set((await gym.entries()).map(({ values }) => values.member))).toEqual(new Set([MEMBER_ID, racer!.id]))
    await gym.book(MEMBER_ID, later)
    const { sale_id } = gym.gym
      .query(`SELECT l.sale_id FROM bookings b JOIN entitlements e ON e.id = b.entitlement_id JOIN benefit_grants g ON g.id = e.benefit_grant_id
        JOIN fulfillments f ON f.id = g.fulfillment_id JOIN sale_line_items l ON l.id = f.sale_line_item_id WHERE b.cancelled_at IS NULL`)
      .get() as { sale_id: string }
    expect((await gym.staff('POST', `/staff/sales/${sale_id}/revoke`, { reason: 'Moved' })).status).toBe(200)
    expect(await gym.entries()).toHaveLength(3)
  })
})

describe('an automation that a payment starts', () => {
  it('starts once, when the sale is paid in full, and not for a refund', async () => {
    const gym = await openGym([ON_PAID])
    const sale = await recordSale(gym)
    const pay = (amount_minor: number) => gym.staff<Schemas['Sale']>('POST', `/staff/sales/${sale.id}/payments`, { amount_minor, method: 'cash' })
    await pay(100)
    expect(await gym.entries()).toHaveLength(0)
    const paid = await pay(sale.total_minor - 100)
    expect(await gym.entries()).toMatchObject([{ values: { member: MEMBER_ID, sale: sale.id } }])
    const payment_id = paid.data.payments[0]!.id
    expect((await gym.staff('POST', `/staff/sales/${sale.id}/refunds`, { payment_id, amount_minor: 100, reason: 'Sorry' })).status).toBe(201)
    expect(await gym.entries()).toHaveLength(1)
  })

  it('starts for a free sale, and only for the chosen products', async () => {
    const chosen = 'SELECT v.product_id FROM prices p JOIN product_variants v ON v.id = p.variant_id WHERE p.id ='
    const probe = await createGym()
    const productOf = (id: string) => (probe.gym.query(`${chosen} ?`).get(id) as { product_id: string }).product_id
    const gym = await openGym([{ ...ON_PAID, start: { kind: 'sale.paid', products: [productOf(MEMBERSHIP_PRICE_ID)] } }])
    const ticket = await gym.staff<Schemas['Sale']>('POST', '/staff/sales', {
      member_id: MEMBER_ID, location_id: LOCATION_ID, price_id: TICKET_PRICE_ID, occurrence_id: OCCURRENCE_ID,
    })
    await payInFull(gym, ticket.data)
    expect(await gym.entries()).toHaveLength(0)
    gym.gym.exec('UPDATE prices SET amount_minor = 0')
    await recordSale(gym)
    expect(await gym.entries()).toHaveLength(1)
  })

  it('keeps the change to an entry whose own action made the free sale', async () => {
    const actions: AppObject['actions'] = [
      { id: 'sell', label: 'Sell', when: { field: 'status', value: 'New' }, asks: [], sets: [], sale: { member: 'member', price: 'price', sale: 'sale' } },
      { id: 'finish', label: 'Finish', asks: [], sets: [{ field: 'status', value: 'Done' }] },
    ]
    const fields = [...INTAKE.fields, field('price', 'reference', { reference_target: 'price' })]
    const gym = await openGym([{ id: 'finish', start: { kind: 'sale.paid' }, action: 'finish', match: 'sale' }], { fields, actions })
    gym.gym.exec('UPDATE prices SET amount_minor = 0')
    const entry = await gym.add({ name: 'A', status: 'New', member: MEMBER_ID, price: MEMBERSHIP_PRICE_ID })
    const sold = await gym.staff<Entry>('POST', `/staff/objects/${entry.object_id}/entries/${entry.id}/actions/sell`, { location_id: LOCATION_ID })
    expect(sold.data.values).toMatchObject({ status: 'Done', sale: expect.any(String) })
    expect((await gym.entries())[0]!.values).toEqual(sold.data.values)
  })
})

describe('an automation that fails', () => {
  it('keeps the booking and says why when a rule refuses the entry', async () => {
    const gym = await openGym([ON_BOOKED], { rules: [{ kind: 'unique', field: 'member' }] })
    await gym.book(MEMBER_ID)
    await gym.book(MEMBER_ID, gym.addSession(0))
    expect(await gym.entries()).toHaveLength(1)
    expect(gym.count('bookings WHERE cancelled_at IS NULL AND confirmed_at IS NOT NULL')).toBe(2)
    expect((await gym.runs()).filter(({ error }) => error)).toMatchObject([
      { entry_name: nameOf(gym), error: 'Member is already used by another entry.' },
    ])
  })

  it('says so when the object is full', async () => {
    const gym = await openGym([ON_PAID])
    const { id } = await gym.add({ name: 'A', status: 'New' })
    gym.gym.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 499)
      INSERT INTO metaobject_entries (id, organization_id, definition_id, handle, name, fields, "values", created_at)
      SELECT 'copy-' || i, organization_id, definition_id, 'copy-' || i, name, fields, "values", created_at FROM metaobject_entries, n WHERE id = '${id}'`)
    await payInFull(gym, await recordSale(gym))
    expect(gym.count('metaobject_entries')).toBe(500)
    expect(await gym.runs()).toMatchObject([{ error: 'An object can have at most 500 entries.' }])
  })

  it('changes nothing when more than 50 entries match', async () => {
    const gym = await openGym([ON_CANCELLED])
    for (let n = 0; n < 51; n += 1) await gym.add({ name: `E${n}`, status: 'New', member: MEMBER_ID })
    expect((await gym.cancel(await gym.book(MEMBER_ID))).status).toBe(200)
    expect((await gym.entries()).every(({ values }) => values.status === 'New')).toBe(true)
    expect(await gym.runs()).toMatchObject([{ error: 'It can change at most 50 entries at once, so nothing changed.' }])
  })

  it('does not count entries that a rule refuses towards the limit', async () => {
    const rules: AppObject['rules'] = [{ kind: 'needed_when', field: 'seen', when: { field: 'status', value: 'Stopped' } }]
    const gym = await openGym([ON_CANCELLED], { rules })
    for (let n = 0; n < 51; n += 1) await gym.add({ name: `E${n}`, status: 'New', member: MEMBER_ID })
    await gym.add({ name: 'Good', status: 'New', member: MEMBER_ID, seen: '2026-12-14' })
    expect((await gym.cancel(await gym.book(MEMBER_ID))).status).toBe(200)
    const stopped = (await gym.entries()).filter(({ values }) => values.status === 'Stopped')
    expect(stopped.map(({ display_name }) => display_name)).toEqual(['Good'])
    expect((await gym.runs()).find(({ error }) => error)?.error).toBe('Seen is needed when Status is Stopped.')
  })

  it('keeps the payment when the database refuses the entry or the whole history', async () => {
    const consoleError = spyOn(console, 'error').mockImplementation(() => undefined)
    const consoleLog = spyOn(console, 'log').mockImplementation(() => undefined)
    const gym = await openGym([ON_PAID])
    gym.gym.exec("CREATE TRIGGER no_entries BEFORE INSERT ON metaobject_entries BEGIN SELECT RAISE(ABORT, 'broken'); END")
    expect((await payInFull(gym, await recordSale(gym))).paid_minor).toBeGreaterThan(0)
    expect(await gym.runs()).toMatchObject([{ error: 'Something went wrong, so nothing changed.' }])
    gym.gym.exec('ALTER TABLE automation_failures RENAME TO hidden')
    expect((await payInFull(gym, await recordSale(gym))).paid_minor).toBeGreaterThan(0)
    consoleError.mockRestore()
    consoleLog.mockRestore()
  })

  it('stops when the app is archived', async () => {
    const gym = await openGym([ON_PAID])
    expect((await gym.staff('POST', `${gym.path}/archive`, { revision: 3 })).status).toBe(200)
    await payInFull(gym, await recordSale(gym))
    expect(gym.count('metaobject_entries')).toBe(0)
  })
})

describe('a manifest with these automations', () => {
  it('refuses one that cannot work', async () => {
    const gym = await createGym()
    const { path, manifest } = await startLockers(gym)
    const save = (automation: unknown, change: Partial<AppObject> = {}) => {
      const objects = [{ ...INTAKE, ...change, automations: [automation] }]
      return gym.staff('PUT', `${path}/draft`, { revision: 1, manifest: { ...manifest, objects, pages: [], member_panels: [], site_pages: [] } })
    }
    const without = (id: string) => ON_BOOKED.adds!.filter((fill) => fill.field !== id)
    const needsSale = { rules: [{ kind: 'needed_when' as const, field: 'sale', when: { field: 'status', value: 'New' } }] }
    const refused: [unknown, Partial<AppObject>?][] = [
      [{ ...ON_BOOKED, adds: without('name') }],
      [{ ...ON_BOOKED, adds: without('status') }],
      [ON_BOOKED, needsSale],
      [{ ...ON_BOOKED, adds: [...without('sale'), { field: 'sale', from: 'sale' }] }],
      [{ ...ON_BOOKED, adds: [...without('member'), { field: 'member', from: 'program' }] }],
      [{ ...ON_BOOKED, adds: [...without('status'), { field: 'status', value: 'Gone' }] }],
      [{ ...ON_BOOKED, adds: [...without('seen'), { field: 'seen', value: '2026-12-14' }] }],
      [{ ...ON_BOOKED, adds: [...without('member'), { field: 'member', value: MEMBER_ID }] }],
      [{ ...ON_BOOKED, adds: [...NEW, NEW[0]] }],
      [{ ...ON_BOOKED, adds: [] }],
      [{ ...ON_BOOKED, action: 'stop', match: 'member' }],
      [{ ...ON_BOOKED, match: 'member' }],
      [{ id: 'none', start: { kind: 'booking.confirmed' } }],
      [{ ...ON_BOOKED, start: { kind: 'added' } }],
      [{ ...ON_BOOKED, start: { kind: 'booking.confirmed', programs: [testId(1)] } }],
      [{ ...ON_BOOKED, start: { kind: 'booking.confirmed', programs: [] } }],
      [{ ...ON_BOOKED, start: { kind: 'booking.confirmed', programs: [PROGRAM_ID, PROGRAM_ID] } }],
      [{ ...ON_BOOKED, start: { kind: 'booking.confirmed', first: false } }],
      [{ ...ON_PAID, start: { kind: 'sale.paid', products: [PROGRAM_ID] } }],
      [{ ...ON_CANCELLED, match: undefined }],
      [{ ...ON_CANCELLED, match: 'sale' }],
      [{ ...ON_CANCELLED, match: 'name' }],
      [{ ...ON_CANCELLED, start: { kind: 'sale.paid' }, match: 'program' }],
      [{ ...ON_CANCELLED, start: { kind: 'changed' } }],
    ]
    for (const [automation, change] of refused) {
      expect({ automation, status: (await save(automation, change)).status }).toEqual({ automation, status: 422 })
    }
    expect((await save({ ...ON_BOOKED, start: { kind: 'booking.confirmed', programs: [PROGRAM_ID], first: true } })).status).toBe(200)
  })

  it('never shows a name that an automation filled in on a public page, also after the automation is gone', async () => {
    const gym = await openGym([ON_BOOKED])
    const live = (await gym.staff<Detail>('GET', gym.path)).data
    const save = async (automations: Automation[], columns: string[]) => {
      const site_pages = [{ slug: 'list', title: 'List', object_type: 'intake', columns }]
      const manifest = { ...live.live!, objects: [{ ...INTAKE, automations }], site_pages }
      return (await gym.staff('PUT', `${gym.path}/draft`, { revision: live.app.revision, manifest })).status
    }
    const programName: Automation = { ...ON_BOOKED, adds: [{ field: 'name', from: 'program_name' }, { field: 'status', value: 'New' }] }
    expect(await save([ON_BOOKED], ['name'])).toBe(422)
    expect(await save([programName], ['name'])).toBe(422)
    expect(await save([], ['name'])).toBe(422)
    expect(await save([ON_BOOKED], ['status'])).toBe(200)
  })
})

describe('the ticket of a program in the program list', () => {
  it('names the product, so staff can choose ticket sales', async () => {
    const gym = await createGym()
    const { data } = await gym.staff<Schemas['ProgramListItem'][]>('GET', '/staff/programs')
    const { product_id } = gym.gym
      .query('SELECT v.product_id FROM prices p JOIN product_variants v ON v.id = p.variant_id WHERE p.id = ?')
      .get(TICKET_PRICE_ID) as { product_id: string }
    expect(data.find(({ id }) => id === PROGRAM_ID)?.ticket_product_id).toBe(product_id)
  })
})
