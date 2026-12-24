import { afterEach, describe, expect, it } from 'bun:test'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import type { Schemas } from '@flowfokus/api'
import { filterRows, prune, totalRows } from '../assistant/records.ts'
import { call, type Chat, openAssistant, type ToolInput, use } from '../test/assistant.ts'
import { addMembers, closeGyms, type Gym, KENNEDY_ID, MEMBER_ID, NOW, recordSale, testId } from '../test/gym.ts'
import { CHAINSAW_ID } from '../test/platform.ts'

afterEach(closeGyms)

const say = (text = 'Done') => fauxAssistantMessage(text)
const changesOf = ({ messages }: Chat) => messages.flatMap(({ change }) => (change ? [change] : []))
const nameOf = (gym: Gym, id: string) => (gym.gym.query('SELECT name FROM members WHERE id = ?').get(id) as { name: string }).name
const rename = (name: string, id = MEMBER_ID) =>
  use(call('read_records', { action: 'getStaffMember', params: { id } }), call('propose_change', { action: 'updateStaffMember', params: { id }, body: { name } }))
const answerTo = (chat: Chat, answer: 'confirm' | 'dismiss', index = 0) =>
  `/staff/assistant/chats/${chat.id}/changes/${changesOf(chat)[index]!.id}/${answer}`

function copySale({ gym }: Gym, saleId: string, times: number) {
  const copy = (table: string, from: string, fresh: Record<string, string>) => {
    const columns = (gym.query(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map(({ name }) => name)
    gym.exec(`WITH RECURSIVE counter(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM counter WHERE n < ${times})
      INSERT INTO ${table} (${columns.join(', ')}) SELECT ${columns.map((name) => fresh[name] ?? name).join(', ')} FROM ${table}, counter WHERE ${from} = '${saleId}'`)
  }
  const id = "'copy-' || n"
  copy('sales', 'id', { id, idempotency_key: id, number_sequence: 'number_sequence + n', number: "number || '-' || n" })
  copy('sale_line_items', 'sale_id', { id: "id || '-' || n", sale_id: id })
}

describe('what the assistant reads', () => {
  it('reads records with the permissions of the person', async () => {
    const { gym, seen, settle } = await openAssistant([
      use(call('read_records', { action: 'listStaffMembers' }), call('read_records', { action: 'listStaffSales' })),
      say(),
    ])
    addMembers(gym, 1)
    const staff = gym.staffWith(['settings:manage', 'members:read'])
    const { data } = await staff<Chat>('POST', '/staff/assistant/chats', { text: 'Who is here?' })
    const { messages } = await settle(data.id)
    expect(messages.filter(({ kind }) => kind === 'step').map(({ state }) => state)).toEqual(['done', 'failed'])
    expect(seen[1]).toContain('Racer 0')
  })

  it('leaves out a day of the business, not of UTC', () => {
    const rows = [{ at: '2026-12-13T17:00:00.000Z' }, { at: '2026-12-14T17:00:00.000Z' }]
    const on = (test: 'is' | 'is_not') => filterRows(rows, [{ field: 'at', test, value: '2026-12-14' }], 'Asia/Kuala_Lumpur')
    expect([on('is'), on('is_not')]).toEqual([[rows[0]], [rows[1]]] as never)
  })

  describe('totals of sales that hold several payments', () => {
    const paid = (method: string, amount_minor: number) => ({ method, amount_minor })
    const sales = [
      { currency: 'MYR', total_minor: 2000, payments: [paid('cash', 500), paid('bank_transfer', 1500)] },
      { currency: 'MYR', total_minor: 3000, payments: [paid('cash', 3000)] },
      { currency: 'MYR', total_minor: 900, payments: [] },
    ]
    const total = (input: Partial<Parameters<typeof totalRows>[1]>) => totalRows(sales, { where: [], sum: [], period: 'day', timezone: 'UTC', ...input })
    const cash = { field: 'payments.method', test: 'is' as const, value: 'cash' }

    it('adds each payment to its own method', () => {
      const answer = total({ sum: ['payments.amount_minor'], groupBy: 'payments.method' })
      expect(answer).toMatchObject({ ok: true, totals: { count: 3, groups: [{ group: 'cash', count: 2 }, { group: 'bank_transfer', count: 1 }, { group: 'none', count: 1 }] } })
      const { totals } = answer as unknown as { totals: Record<string, string> & { groups: Record<string, string>[] } }
      expect([totals, ...totals.groups].map((group) => group['payments.amount_minor']!.replace(/[^\d.]/g, ''))).toEqual(['50.00', '35.00', '15.00', '0.00'])
    })

    it('adds up only the payments that pass the filter', () => {
      expect(JSON.stringify(total({ sum: ['payments.amount_minor'], where: [cash] }))).toContain('35.00')
    })

    it('keeps the full amount of each sale when no payment is added up', () => {
      expect(JSON.stringify(total({ sum: ['total_minor'], where: [cash] }))).toContain('50.00')
    })

    it('refuses to split the amount of a sale between its payments', () => {
      expect(total({ sum: ['total_minor'], groupBy: 'payments.method' })).toMatchObject({ ok: false, problem: expect.stringContaining('Sum a field of payments') })
    })
  })

  it('never sends the link of an invitation or a file', () => {
    const team = { invitations: [{ email: 'a@example.test', accept_url: 'https://example.test/secret' }] }
    expect(prune(team, 'UTC')).toEqual({ invitations: [{ email: 'a@example.test' }] })
  })

  it('counts every sale, also past the first page of the list', async () => {
    const { gym, seen, ask } = await openAssistant([
      use(call('total_records', { action: 'listStaffSales', where: [{ field: 'purchased_at', test: 'from', value: '2026-12' }], sum: ['total_minor'], group_by: 'payment_status' })),
      say(),
    ])
    const sale = await recordSale(gym)
    const before = gym.count("sales WHERE created_at >= '2026-12'")
    copySale(gym, sale.id, 230)
    await ask('How many sales this month?')
    expect(seen[1]).toContain(`\\"count\\":${before + 230}`)
    expect(seen[1]).not.toContain('incomplete')
    expect((await gym.staff('GET', '/staff/sales?offset=-1')).status).toBe(400)
  })

  it.each([
    [{ action: 'listStaffMembers', where: [{ field: 'nickname', test: 'is', value: 'x' }] }, 'No record has the field nickname. The fields are id, name, email, created_at.'],
    [{ action: 'getStaffMember', params: { id: '..' } }, 'must be an id that a read returned'],
    [{ action: 'createStaffMember' }, 'is not an action that reads records'],
  ])('says why it cannot read: %#', async (input, problem) => {
    const { seen, ask } = await openAssistant([use(call('read_records', input as ToolInput)), say()])
    await ask('Read')
    expect(seen[1]).toContain(problem)
  })

  it('opens the page of a record that exists', async () => {
    const { ask } = await openAssistant([
      use(call('open_record', { page: 'member', record_id: testId(1) })),
      use(call('open_record', { page: 'member', record_id: MEMBER_ID })),
      say(),
    ])
    const chat = await ask('Show the member')
    expect(chat.messages.slice(1, 3).map(({ state }) => state)).toEqual(['failed', 'done'])
    expect(chat.destination).toEqual({ id: 1, page: 'member', record_id: MEMBER_ID })
  })
})

describe('a change that the assistant prepares', () => {
  it('waits for a person, and is made once', async () => {
    const { gym, seen, ask, settle } = await openAssistant([rename('Aina Rahman'), say('Ready to confirm.'), say('It is changed.')])
    const old = nameOf(gym, MEMBER_ID)
    const chat = await ask('Rename this member')
    expect(changesOf(chat)).toMatchObject([
      {
        title: "Change a member's name or email",
        state: 'waiting',
        destructive: false,
        facts: [{ label: 'Member', value: old }, { label: 'Name', value: 'Aina Rahman', before: old }],
      },
    ])
    expect(nameOf(gym, MEMBER_ID)).toBe(old)

    expect((await gym.staff('POST', answerTo(chat, 'confirm'))).status).toBe(200)
    expect(nameOf(gym, MEMBER_ID)).toBe('Aina Rahman')
    const after = await settle(chat.id)
    expect(changesOf(after)).toMatchObject([{ state: 'done', problem: null }])
    expect(after.messages.slice(-2).map(({ kind, text }) => [kind, text])).toEqual([['person', 'Confirmed'], ['assistant', 'It is changed.']])
    expect(seen[2]).toContain('The person confirmed this change, and it is made.')
    for (const answer of ['confirm', 'dismiss'] as const) {
      expect(await gym.staff('POST', answerTo(chat, answer))).toMatchObject({ status: 409, code: 'assistant_change_closed' })
    }
  })

  it('records a payment once when two confirmations arrive together', async () => {
    let saleId = ''
    const { gym, ask } = await openAssistant([
      () => use(
        call('read_records', { action: 'getStaffSale', params: { id: saleId } }),
        call('propose_change', { action: 'createStaffSalePayment', params: { id: saleId }, body: { amount_minor: 1000, method: 'bank_transfer', reference: 'bank_transfer' } }),
      ),
      say(),
      say(),
    ])
    const sale = await recordSale(gym)
    saleId = sale.id
    const before = gym.count('payments')
    const chat = await ask('They paid 10')
    expect(changesOf(chat)[0]!.facts.find(({ label }) => label === 'Amount')!.value).toContain('10.00')
    expect(changesOf(chat)[0]!.facts.slice(-2).map(({ value }) => value)).toEqual(['Bank transfer', 'bank_transfer'])
    const path = answerTo(chat, 'confirm')
    const answers = await Promise.all([gym.staff('POST', path), gym.staff('POST', path)])
    expect(answers.map(({ status }) => status).sort((a, b) => a - b)).toEqual([200, 409])
    expect(gym.count('payments')).toBe(before + 1)
  })

  it('shows a new price beside the old one, and nothing that stays the same', async () => {
    let product: Schemas['StaffProduct']
    const { gym, ask } = await openAssistant([
      () => {
        const [variant] = product.variants
        const price = variant!.prices.find(({ archived_at }) => !archived_at)!
        const body = { variants: [{ id: variant!.id, price: { amount_minor: 42_000, duration_days: price.duration_days, label: price.label } }, { name: 'Yearly', price: { amount_minor: 90_000, duration_days: 365 } }] }
        return use(call('read_records', { action: 'listStaffProducts' }), call('propose_change', { action: 'updateStaffProduct', params: { id: product.id }, body } as unknown as ToolInput))
      },
      say(),
    ])
    product = (await gym.staff<Schemas['StaffProduct'][]>('GET', '/staff/products')).data.find(({ variants }) => variants.length === 1)!
    const [, price, added, ...others] = changesOf(await ask('New price'))[0]!.facts
    expect(others).toEqual([])
    expect(price).toMatchObject({ label: 'Amount', value: expect.stringContaining('420.00'), before: expect.stringMatching(/\d/) })
    expect(added!.label).toBe('New variant')
    expect(added!.value).toMatch(/^Name: Yearly, Amount: .*900\.00, Duration: 365 days$/)
  })

  it('shows the name that a new price loses, and the other prices that it ends', async () => {
    let product: Schemas['StaffProduct']
    const { gym, ask } = await openAssistant([
      () => {
        const body = { variants: [{ id: product.variants[0]!.id, price: { amount_minor: 42_000, duration_days: 30 } }] }
        return use(call('read_records', { action: 'listStaffProducts' }), call('propose_change', { action: 'updateStaffProduct', params: { id: product.id }, body } as unknown as ToolInput))
      },
      say(),
    ])
    const variants = [{ name: 'Monthly', benefits: [{ name: 'Gym access' }], price: { amount_minor: 40_000, duration_days: 30, label: 'Student rate' } }]
    product = (await gym.staff<Schemas['StaffProduct']>('POST', '/staff/products', { name: 'Open mat', variants })).data
    await gym.staff('POST', `/staff/products/${product.id}/prices`, { variant_id: product.variants[0]!.id, amount_minor: 99_000, duration_days: 90, label: 'Quarter' })
    const chat = await ask('New price')
    const facts = changesOf(chat)[0]!.facts
    const shown = facts.map(({ label, value, before }) => `${label}: ${before} > ${value}`).join('\n')
    expect(facts.map(({ label }) => label)).toEqual(['Product', 'Amount', 'Label', 'Other prices that end'])
    expect(shown).toContain('Label: Student rate > 30 days')
    expect(shown).toMatch(/Other prices that end: null > Quarter · .*990\.00/)
    await gym.staff('POST', answerTo(chat, 'confirm'))
    const held = (await gym.staff<Schemas['StaffProduct'][]>('GET', '/staff/products')).data.find(({ id }) => id === product.id)!
    expect(held.variants[0]!.prices.filter(({ archived_at }) => !archived_at)).toMatchObject([{ label: '30 days', amount_minor: 42_000 }])
  })

  it('names the record whose added fields change, and not the screen', async () => {
    const values: Record<string, string> = {}
    const { gym, ask } = await openAssistant([
      () => use(
        call('read_records', { action: 'getStaffMember', params: { id: MEMBER_ID } }),
        call('propose_change', { action: 'saveStaffRecordFields', params: { screen: 'member', id: MEMBER_ID }, body: { updated_at: null, values } } as unknown as ToolInput),
      ),
      say(),
    ])
    const { data: held } = await gym.staff<Schemas['ScreenFields'][]>('GET', '/staff/screen-fields')
    const { updated_at } = held.find(({ screen }) => screen === 'member')!
    const saved = await gym.staff<Schemas['ScreenFields']>('PUT', '/staff/screen-fields/member', { updated_at, fields: [{ label: 'Nickname', kind: 'text' }] })
    values[saved.data.fields[0]!.id] = 'Ace'
    expect(changesOf(await ask('Save the nickname'))[0]!.facts).toEqual([
      { label: 'Member', value: nameOf(gym, MEMBER_ID), before: null },
      { label: 'Nickname', value: 'Ace', before: null },
    ])
  })

  it('opens a page of an app, and names the pages when there is no such page', async () => {
    const open = (page: string) => use(call('open_app_page', { page }))
    const { gym, seen, ask } = await openAssistant([open('Towels'), open('lockers'), say()])
    const { data: app } = await gym.staff<Schemas['AppDetail']>('POST', '/staff/apps', { blueprint: 'locker-rentals' })
    await gym.staff('POST', `/staff/apps/${app.app.id}/apply`, { revision: 1 })
    expect((await ask('Show the lockers')).destination).toEqual({ id: 1, page: 'app_page', app_slug: 'locker-rentals', page_slug: 'lockers' })
    expect(seen[1]).toContain('No page has this title. The pages are: Locker rentals: Locker wall, Locker rentals: Lockers')
  })

  it('runs an action of an app, and names the app records in it', async () => {
    let params = {}
    const { gym, ask } = await openAssistant([
      use(call('read_records', { action: 'getStaffAppPage', params: { app: 'locker-rentals', page: 'lockers' } })),
      () => use(
        call('read_records', { action: 'getStaffMember', params: { id: MEMBER_ID } }),
        call('propose_change', { action: 'runStaffObjectEntryAction', params: { ...params, id: MEMBER_ID }, body: { values: { member: MEMBER_ID } } }),
        call('propose_change', { action: 'runStaffObjectEntryAction', params, body: { values: { member: MEMBER_ID, rented_until: '2027-03-31' } } }),
      ),
      say(),
      say(),
    ])
    const { data: app } = await gym.staff<Schemas['AppDetail']>('POST', '/staff/apps', { blueprint: 'locker-rentals' })
    await gym.staff('POST', `/staff/apps/${app.app.id}/apply`, { revision: 1 })
    const page = async () => (await gym.staff<Schemas['AppPageView']>('GET', '/staff/app-pages/locker-rentals/lockers')).data.blocks.find(({ table }) => table)!.table!
    const { object_id: id, actions } = await page()
    await gym.staff('POST', `/staff/objects/${id}/entries`, { values: { number: 'A1', status: 'Free' } })
    const entry = (await page()).entries[0]!
    params = { id: id!, entryId: entry.id, actionId: entry.available_actions[0]! }
    const chat = await ask('Rent A1 to this member until March')
    expect(changesOf(chat)).toHaveLength(1)
    expect(changesOf(chat)[0]!.facts.map(({ value }) => value)).toEqual(expect.arrayContaining(['A1', nameOf(gym, MEMBER_ID), actions.find(({ id: key }) => key === entry.available_actions[0])!.label]))
    await gym.staff('POST', answerTo(chat, 'confirm'))
    expect((await page()).entries[0]!.values.status).toBe('Rented')
  })

  it('makes a draft live after a person sees what changes', async () => {
    let id = ''
    const apply = (revision: number) => call('propose_change', { action: 'applyStaffApp', params: { id }, body: { revision } } as unknown as ToolInput)
    const { gym, seen, ask } = await openAssistant([() => use(apply(7), apply(2)), say(), say()])
    const { data } = await gym.staff<Schemas['AppDetail']>('POST', '/staff/apps', { blueprint: 'locker-rentals' })
    id = data.app.id
    const [locker] = data.draft!.objects
    const automations = [{ id: 'ends', start: { kind: 'date' as const, field: 'rented_until', days: 0 }, action: 'release' }]
    const saved = await gym.staff('PUT', `/staff/apps/${id}/draft`, { revision: 1, manifest: { ...data.draft, objects: [{ ...locker!, automations }] } })
    expect(saved.status).toBe(200)
    const chat = await ask('Make it live')
    expect(seen[1]).toContain('The app is at revision 2 now.')
    expect(changesOf(chat)).toMatchObject([{ state: 'waiting', facts: [{ label: 'App', value: 'Locker rentals' }, { label: 'Changes' }] }])
    expect(changesOf(chat)[0]!.facts[1]!.value.split('\n')).toEqual(expect.arrayContaining(['Added object Locker', expect.stringMatching(/^Added automation Release .* in Locker$/), 'Added page Lockers']))
    const live = async () => (await gym.staff<Schemas['AppDetail']>('GET', `/staff/apps/${id}`)).data.app.live_version
    expect(await live()).toBeNull()
    await gym.staff('POST', answerTo(chat, 'confirm'))
    expect(await live()).toBe(1)
  })

  it('does not make a draft live that changed after the person saw it', async () => {
    let id = ''
    const { gym, ask, read } = await openAssistant([
      () => use(call('propose_change', { action: 'applyStaffApp', params: { id }, body: { revision: 1 } } as unknown as ToolInput)),
      say(),
      say(),
    ])
    const { data } = await gym.staff<Schemas['AppDetail']>('POST', '/staff/apps', { blueprint: 'locker-rentals' })
    id = data.app.id
    const chat = await ask('Make it live')
    await gym.staff('PUT', `/staff/apps/${id}/draft`, { revision: 1, manifest: { ...data.draft, name: 'Other' } })
    await gym.staff('POST', answerTo(chat, 'confirm'))
    expect(changesOf(await read(chat.id))).toMatchObject([{ state: 'failed' }])
    expect((await gym.staff<Schemas['AppDetail']>('GET', `/staff/apps/${id}`)).data.app.live_version).toBeNull()
  })

  it('is checked again with the permissions of the person who confirms', async () => {
    const { gym, ask, read } = await openAssistant([rename('Someone else'), say(), say('You may not do that.')])
    const old = nameOf(gym, MEMBER_ID)
    const chat = await ask('Rename this member')
    await gym.staffWith(['settings:manage'])('POST', answerTo(chat, 'confirm'))
    expect(changesOf(await read(chat.id))).toMatchObject([{ state: 'failed', problem: expect.stringContaining('permission') }])
    expect(nameOf(gym, MEMBER_ID)).toBe(old)
  })

  it('tells the model about a dismissal with the next message', async () => {
    const { gym, seen, ask, settle } = await openAssistant([rename('Wrong'), say(), say('Fine.')])
    const chat = await ask('Rename this member')
    expect(changesOf((await gym.staff<Chat>('POST', answerTo(chat, 'dismiss'))).data)).toMatchObject([{ state: 'dismissed' }])
    await gym.staff('POST', `/staff/assistant/chats/${chat.id}/messages`, { text: 'No, leave it' })
    await settle(chat.id)
    expect(seen[2]).toContain('The person dismissed this change.')
  })

  it('takes the place of an earlier one, also when it names another record', async () => {
    const { gym, seen, ask, settle, clock } = await openAssistant([rename('Ana'), say(), rename('Ana', testId(100)), say()], { clock: { now: NOW } })
    addMembers(gym, 1)
    const chat = await ask('Rename this member to Ana')
    clock.now = new Date(NOW.getTime() + 1000)
    await gym.staff('POST', `/staff/assistant/chats/${chat.id}/messages`, { text: 'No, the other member' })
    expect(changesOf(await settle(chat.id)).map(({ state }) => state)).toEqual(['dismissed', 'waiting'])
    expect(seen[3]).toContain('no_longer_waiting')
  })

  it('goes on when the last of several changes has an answer', async () => {
    const [first, second] = [testId(100), testId(101)]
    const { gym, model, ask, settle } = await openAssistant([use(...rename('One', first).content as never[], ...rename('Two', second).content as never[]), say(), say('Both are changed.')])
    addMembers(gym, 2)
    const chat = await ask('Rename both')
    await gym.staff('POST', answerTo(chat, 'confirm', 0))
    expect(model.state.callCount).toBe(2)
    await gym.staff('POST', answerTo(chat, 'confirm', 1))
    expect((await settle(chat.id)).messages.at(-1)).toMatchObject({ text: 'Both are changed.' })
    expect([nameOf(gym, first), nameOf(gym, second)]).toEqual(['One', 'Two'])
  })

  it('can be confirmed again when the first try was cut off', async () => {
    const { gym, ask, read, clock } = await openAssistant([rename('Again'), say(), say()], { clock: { now: NOW } })
    const chat = await ask('Rename this member')
    const { server } = gym.assistant(CHAINSAW_ID)
    expect(await (await server).claimChange(KENNEDY_ID, chat.id, changesOf(chat)[0]!.id)).toMatchObject({ ok: true })
    expect(changesOf(await read(chat.id))).toMatchObject([{ state: 'running' }])
    clock.now = new Date(NOW.getTime() + 61_000)
    expect(changesOf(await read(chat.id))).toMatchObject([{ state: 'waiting' }])
    expect((await gym.staff('POST', answerTo(chat, 'confirm'))).status).toBe(200)
    expect(nameOf(gym, MEMBER_ID)).toBe('Again')
  })

  it('does not wait longer than a day', async () => {
    const { gym, ask, read, clock } = await openAssistant([rename('Late'), say()], { clock: { now: NOW } })
    const chat = await ask('Rename this member')
    clock.now = new Date(NOW.getTime() + 25 * 60 * 60 * 1000)
    expect(changesOf(await read(chat.id))).toMatchObject([{ state: 'dismissed' }])
    expect((await gym.staff('POST', answerTo(chat, 'confirm'))).status).toBe(409)
  })

  it.each([
    [{ action: 'updateStaffMember', params: { id: testId(9) }, body: { name: 'X' } }, 'Check that each id is of the right kind'],
    [{ action: 'createStaffBooking', body: { member_id: MEMBER_ID, occurrence_id: testId(9), entitlement_id: testId(8) } }, 'Read the record with the id'],
    [{ action: 'updateStaffMember', params: { id: MEMBER_ID }, body: { nickname: 'X' } }, 'is not a field of this action'],
    [{ action: 'updateStaffMember', params: { id: `${MEMBER_ID}/link` }, body: { name: 'X' } }, 'must be an id that a read returned'],
    [{ action: 'createStaffSale', body: { member_id: MEMBER_ID } }, 'is needed'],
    [{ action: 'createStaffProduct', body: {} }, 'is not a change you can prepare'],
    [{ action: 'confirmStaffAssistantChange' }, 'is not a change you can prepare'],
  ])('is refused when it would not work: %#', async (input, problem) => {
    const { seen, ask } = await openAssistant([use(call('propose_change', input as ToolInput)), say()])
    const chat = await ask('Do it')
    expect(changesOf(chat)).toEqual([])
    expect(seen[1]).toContain(problem)
  })

  it('belongs to the person who started the chat', async () => {
    const { gym, ask } = await openAssistant([rename('Taken'), say()])
    const chat = await ask('Rename this member')
    const { server } = gym.assistant(CHAINSAW_ID)
    expect(await (await server).claimChange(testId(700), chat.id, changesOf(chat)[0]!.id)).toEqual({ ok: false, reason: 'not_found' })
  })
})
