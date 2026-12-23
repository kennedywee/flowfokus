import { afterEach, describe, expect, it } from 'bun:test'
import type { Permission, Schemas } from '@flowfokus/api'
import type { ToolCaller } from '../organization/domain/apps/define-tool.ts'
import { runAppTool } from '../organization/domain/apps/tools.ts'
import { createOrganizationRuntime } from '../organization/runtime.ts'
import { openCodeLoader } from '../test/code.ts'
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
  sellMembership,
  TICKET_PRICE_ID,
} from '../test/gym.ts'
import { CHAINSAW_ID, createMigratedStorage } from '../test/platform.ts'

afterEach(closeGyms)

const HOST_ID = '00000000-0000-4000-8000-000000000034'

type Detail = Schemas['AppDetail']
type Fields = Schemas['RecordFields']
type Manifest = Schemas['AppManifest']
type Organization = Schemas['StaffOrganization']

const LEVEL: Schemas['AppField'] = { id: 'level', label: 'Level', kind: 'choice', required: false, options: ['Low', 'High'] }
const rule = (booking: string, sale = 'return { allow: true }') => `export default {
  book({ member, program, session, records }) { ${booking} },
  sell({ member, price, records }) { ${sale} },
}`
const ONLY_HIGH = "return member.values.level === 'High' ? { allow: true } : { refuse: 'Only for high levels.' }"

const manifestOf = (code: string): Manifest => ({
  schema_version: 1,
  name: 'Levels',
  icon: 'activity',
  objects: [],
  pages: [],
  member_panels: [],
  record_fields: { member: [LEVEL] },
  decisions: [
    { id: 'book', label: 'Level check', asked: 'booking', reads: [{ as: 'bookings', object_type: '$bookings' }] },
    { id: 'sell', label: 'Sale check', asked: 'sale', reads: [{ as: 'sales', object_type: '$sales' }] },
  ],
  sidebar: { groups: [{ label: 'Shop', items: [{ page: 'members', label: 'Players' }, { page: 'sales' }] }] },
  code,
})

async function openRules(code: string, onRun?: () => void) {
  const gym = await createGym({ now: NOW }, { APP_CODE: openCodeLoader(onRun) })
  const started = await gym.staff<Detail>('POST', '/staff/apps', { manifest: manifestOf(code) })
  expect(started.status).toBe(201)
  const path = `/staff/apps/${started.data.app.id}`
  expect((await gym.staff('POST', `${path}/apply`, { revision: 1 })).status).toBe(200)
  let revision = 2
  const release = async (manifest: Manifest) => {
    expect((await gym.staff('PUT', `${path}/draft`, { revision, manifest })).status).toBe(200)
    const applied = await gym.staff('POST', `${path}/apply`, { revision: revision + 1 })
    if (applied.status === 200) revision += 2
    return applied
  }
  const setLevel = async (memberId: string, level: string) => {
    const at = `/staff/screen-fields/member/${memberId}`
    const { data } = await gym.staff<Fields>('GET', at)
    return gym.staff<Fields>('PUT', at, { updated_at: data.updated_at, values: { level } })
  }
  const sell = (body: object = {}, key?: string, send = gym.staff) =>
    send<Schemas['Sale']>('POST', '/staff/sales', { member_id: MEMBER_ID, location_id: LOCATION_ID, price_id: MEMBERSHIP_PRICE_ID, ...body }, key)
  return { gym, path, release, setLevel, sell }
}

const errorOf = async (gym: Awaited<ReturnType<typeof createGym>>, path: string, body: object) => {
  const init = { method: 'POST', headers: { ...gym.staffHeaders, 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(body) }
  return ((await (await gym.app.request(path, init, gym.env)).json()) as Schemas['ErrorResponse']).error
}

describe('decisions of an app', () => {
  it('asks about a booking of staff and of a member, with the reason for the refusal', async () => {
    const { gym, setLevel } = await openRules(rule(ONLY_HIGH))
    const [member] = addMembers(gym, 1)
    const { entitlementId } = await sellMembership(gym, member!.id)
    const body = { occurrence_id: OCCURRENCE_ID, entitlement_id: entitlementId }
    expect(await errorOf(gym, '/staff/bookings', { ...body, member_id: member!.id })).toEqual({ code: 'booking_not_allowed', message: 'Only for high levels.' })
    expect(await gym.member(0)('POST', '/member/bookings', body)).toMatchObject({ status: 422, code: 'booking_not_allowed' })
    expect(gym.count('entitlement_usages')).toBe(0)
    await setLevel(member!.id, 'High')
    expect((await gym.member(0)('POST', '/member/bookings', body)).status).toBe(201)
    await setLevel(member!.id, 'Low')
    expect((await gym.member(0)('POST', '/member/bookings', body)).status).toBe(200)
  })

  it('asks for every member that a ticket is for, and never about a guest', async () => {
    const { gym, setLevel, sell } = await openRules(rule(ONLY_HIGH))
    const [buyer, other] = addMembers(gym, 2)
    await setLevel(buyer!.id, 'High')
    const checkOut = (attendees?: object[]) =>
      gym.member(0)<Schemas['Checkout']>('POST', '/member/checkouts', { price_id: TICKET_PRICE_ID, occurrence_id: OCCURRENCE_ID, quantity: attendees?.length ?? 1, attendees })
    const ticket = { member_id: buyer!.id, price_id: TICKET_PRICE_ID, occurrence_id: OCCURRENCE_ID }
    expect((await sell({ ...ticket, quantity: 2, attendees: [{ member_id: buyer!.id }, { member_id: other!.id }] })).code).toBe('booking_not_allowed')
    expect((await sell({ ...ticket, member_id: other!.id })).code).toBe('booking_not_allowed')
    expect(gym.count('sales')).toBe(0)
    await setLevel(buyer!.id, 'Low')
    for (const attendees of [undefined, [{ self: true }], [{ member_id: buyer!.id }]]) {
      expect((await checkOut(attendees)).code).toBe('booking_not_allowed')
    }
    expect(gym.count('checkouts')).toBe(0)
    await setLevel(buyer!.id, 'High')
    expect((await checkOut([{ self: true }, { guest_name: 'Guest' }])).status).toBe(201)
  })

  it('tells a member on the site nothing about another member or about what is not published', async () => {
    let runs = 0
    const { gym, setLevel } = await openRules(rule(ONLY_HIGH, "return { refuse: price.product + ' is closed.' }"), () => (runs += 1))
    const [buyer, other] = addMembers(gym, 2)
    await setLevel(buyer!.id, 'High')
    runs = 0
    const ticket = { price_id: TICKET_PRICE_ID, occurrence_id: OCCURRENCE_ID, quantity: 1 }
    const spy = await gym.member(0)('POST', '/member/checkouts', { ...ticket, attendees: [{ member_id: other!.id }] })
    expect(spy.code).toBe('sale_not_allowed')
    expect(runs).toBe(1)
    runs = 0
    gym.gym.exec('UPDATE programs SET published = 0')
    expect((await gym.member(0)('POST', '/member/checkouts', ticket)).status).toBe(404)
    gym.gym.exec('UPDATE programs SET published = 1')
    gym.gym.exec('UPDATE products SET published = 0')
    expect((await gym.member(0)('POST', '/member/checkouts', ticket)).status).toBe(404)
    expect(runs).toBe(0)
  })

  it('asks about a renewal', async () => {
    const { gym, sell, release } = await openRules(rule('return { allow: true }'))
    await sellMembership(gym)
    expect((await release(manifestOf(rule('return { allow: true }', "return { refuse: price.product + ' is closed.' }")))).status).toBe(200)
    const renew = () => gym.staff('POST', `/staff/members/${MEMBER_ID}/renewals`, { location_id: LOCATION_ID }, 'renewal-one')
    expect((await renew()).code).toBe('sale_not_allowed')
    expect((await sell()).code).toBe('sale_not_allowed')
    expect(gym.count('sales')).toBe(1)
    expect((await release(manifestOf(rule('return { allow: true }')))).status).toBe(200)
    expect((await renew()).status).toBe(201)
    expect((await release(manifestOf(rule('return { allow: true }', "return { refuse: 'Closed.' }")))).status).toBe(200)
    expect((await renew()).status).toBe(200)
  })

  it('returns the booking of an open time again without asking', async () => {
    const { gym } = await openRules(rule("return records.bookings.length === 0 ? { allow: true } : { refuse: 'One booking for each member.' }"))
    const { entitlementId } = await sellMembership(gym)
    gym.gym.query("UPDATE entitlements SET program_ids = '[]', program_kind = NULL WHERE id = ?").run(entitlementId)
    const input = { name: 'Massage', kind: 'appointment', location_id: LOCATION_ID, capacity: 1, duration_minutes: 60, host_ids: [HOST_ID] }
    const program = await gym.staff<Schemas['ProgramDetail']>('POST', '/staff/programs', input)
    const hours = [{ location_id: LOCATION_ID, weekday: 2, starts_at: '09:00', ends_at: '12:00' }]
    expect((await gym.staff('PUT', `/staff/hosts/${HOST_ID}/hours`, { hours })).status).toBe(200)
    const book = (clock: string) => {
      const open_time = { program_id: program.data.id, host_id: HOST_ID, starts_at: `2026-12-15T${clock}:00+08:00` }
      return gym.staff('POST', '/staff/bookings', { member_id: MEMBER_ID, entitlement_id: entitlementId, open_time })
    }
    expect((await book('09:00')).status).toBe(201)
    expect((await book('09:00')).status).toBe(200)
    expect((await book('10:00')).code).toBe('booking_not_allowed')
  })

  it('asks about a sale, but not when the same request comes again', async () => {
    const once = "return records.sales.length === 0 ? { allow: true } : { refuse: 'One sale for each member.' }"
    const { gym, sell } = await openRules(rule('return { allow: true }', once))
    expect((await sell({}, 'request-one')).status).toBe(201)
    expect((await sell({}, 'request-one')).status).toBe(200)
    expect((await sell({}, 'request-two')).code).toBe('sale_not_allowed')
    addMembers(gym, 1)
    const buy = (key: string) => gym.member(0)('POST', '/member/checkouts', { price_id: MEMBERSHIP_PRICE_ID, quantity: 1 }, key)
    expect((await buy('request-three')).status).toBe(201)
    expect((await buy('request-three')).status).toBe(200)
  })

  it('books nothing when the code breaks, and shows the cause only to people who manage apps', async () => {
    for (const body of ["throw new Error('secret cause')", 'return null', 'return { allow: false }', "return { allow: true, refuse: 'both' }", "return { refuse: ' ' }"]) {
      const { gym, sell } = await openRules(rule('return { allow: true }', body))
      const input = { member_id: MEMBER_ID, location_id: LOCATION_ID, price_id: MEMBERSHIP_PRICE_ID }
      expect(await errorOf(gym, '/staff/sales', input)).toMatchObject({ code: 'code_failed', details: { code: [expect.any(String)] } })
      expect((await sell({}, undefined, gym.staffWith(['purchases:create', 'purchases:read']))).code).toBe('code_failed')
      expect(gym.count('sales')).toBe(0)
    }
  })

  it('gives up when a fact changed while the code ran', async () => {
    let change: (() => void) | undefined
    const { gym, sell } = await openRules(rule('return { allow: true }', 'return { allow: true }'), () => change?.())
    change = () => gym.gym.exec(`UPDATE members SET name = 'Someone Else' WHERE id = '${MEMBER_ID}'`)
    expect(await sell()).toMatchObject({ status: 409, code: 'version_conflict' })
    expect(gym.count('sales')).toBe(0)
  })

  it('stops asking when the app is archived', async () => {
    const { gym, sell, path } = await openRules(rule('return { allow: true }', "return { refuse: 'Closed.' }"))
    expect((await sell()).code).toBe('sale_not_allowed')
    expect((await gym.staff('POST', `${path}/archive`, { revision: 2 })).status).toBe(200)
    expect((await sell()).status).toBe(201)
    expect((await gym.staff<Organization>('GET', '/staff/organization')).data.sidebar).toBeUndefined()
  })
})

describe('what an app adds to the records and the sidebar', () => {
  it('changes only through the app, and keeps values when a version comes back', async () => {
    const { gym, release, setLevel, path } = await openRules(rule('return { allow: true }'))
    await setLevel(MEMBER_ID, 'High')
    const load = async () => (await gym.staff<Schemas['ScreenFields'][]>('GET', '/staff/screen-fields')).data.find(({ screen }) => screen === 'member')!
    const before = await load()
    const own = { label: 'Nickname', kind: 'text' }
    const save = async (fields: object[]) => gym.staff('PUT', '/staff/screen-fields/member', { updated_at: (await load()).updated_at, fields })
    expect((await save([own])).code).toBe('validation_failed')
    expect((await save([...before.fields, own])).status).toBe(200)

    const { record_fields: _gone, ...bare } = manifestOf(rule('return { allow: true }'))
    expect((await release(bare)).status).toBe(200)
    expect((await load()).fields.map(({ label }) => label)).toEqual(['Nickname'])
    expect((await gym.staff('POST', `${path}/restore`, { revision: 4, version: 1 })).status).toBe(200)
    expect((await load()).fields.map(({ label }) => label).sort()).toEqual(['Level', 'Nickname'])
    expect((await gym.staff<Fields>('GET', `/staff/screen-fields/member/${MEMBER_ID}`)).data.values.level).toBe('High')
  })

  it('shows the sidebar of one app, and refuses a second', async () => {
    const { gym } = await openRules(rule('return { allow: true }'))
    const { data } = await gym.staff<Organization>('GET', '/staff/organization')
    expect(data.sidebar).toEqual({ app: 'levels', groups: manifestOf('').sidebar!.groups })
    const { record_fields: _own, decisions: _asked, code: _code, ...second } = manifestOf('')
    const started = await gym.staff<Detail>('POST', '/staff/apps', { manifest: { ...second, name: 'Second' } })
    expect(started).toMatchObject({ status: 422, code: 'validation_failed' })
    const golf = await gym.staff<Detail>('POST', '/staff/apps', { blueprint: 'golf-club' })
    expect(golf.status).toBe(201)
    expect(golf.data.draft!.sidebar).toBeUndefined()
  })

  it('arranges the page of a record, and says so among the changes', async () => {
    const { gym, path } = await openRules(rule('return { allow: true }'))
    const load = async () => (await gym.staff<Organization>('GET', '/staff/organization')).data.record_pages
    expect(await load()).toBeUndefined()
    const record_pages: Manifest['record_pages'] = { member: [{ section: 'forms' }, { section: 'timeline', hidden: true }], sale: [{ section: 'items' }] }
    const manifest = { ...manifestOf(rule('return { allow: true }')), record_pages }
    const draft = await gym.staff<Detail>('PUT', `${path}/draft`, { revision: 2, manifest })
    expect(draft.data.changes).toEqual([{ action: 'changed', subject: 'record_page', name: 'member page', parent: null, entry_count: null }])
    expect((await gym.staff('POST', `${path}/apply`, { revision: 3 })).status).toBe(200)
    expect(await load()).toEqual(record_pages)
  })

  it('refuses parts that do not fit together', async () => {
    const gym = await createGym({ now: NOW }, { APP_CODE: openCodeLoader() })
    const good = manifestOf(rule('return { allow: true }'))
    const { data: screens } = await gym.staff<Schemas['ScreenFields'][]>('GET', '/staff/screen-fields')
    const { updated_at } = screens.find(({ screen }) => screen === 'member')!
    const own = await gym.staff<Schemas['ScreenFields']>('PUT', '/staff/screen-fields/member', { updated_at, fields: [{ label: 'Nickname', kind: 'text' }] })
    const nickname = own.data.fields[0]!.id
    const bad: Partial<Manifest>[] = [
      { code: undefined },
      { code: 'export default { book: () => ({ allow: true }) }' },
      { decisions: [{ id: 'book', label: 'Level check', asked: 'booking', reads: [{ as: 'lockers', object_type: 'locker' }] }] },
      { record_fields: { member: [{ ...LEVEL, id: 'membership' }] } },
      { record_fields: { member: [{ ...LEVEL, id: nickname }] } },
      { sidebar: { groups: [{ items: [{ app_page: 'nowhere' }] }] } },
      { sidebar: { groups: [{ items: [{ page: 'members' }, { page: 'members' }] }] } },
      { sidebar: undefined, record_pages: { member: [{ section: 'forms' }] } },
      { record_pages: { member: [{ section: 'holds', hidden: true }] } },
      { record_pages: { sale: [{ section: 'payments', hidden: true }] } },
      { record_pages: { member: [{ section: 'forms', hidden: true }] } },
      { record_pages: { program: [{ section: 'ways', hidden: true }] } },
      { record_pages: { sale: [{ section: 'activity' }, { section: 'activity' }] } },
    ]
    for (const change of bad) {
      expect(await gym.staff('POST', '/staff/apps', { manifest: { ...good, ...change } })).toMatchObject({ status: 422, code: 'validation_failed' })
    }
  })
})

describe('the tools of an agent', () => {
  it('tries a decision on made-up values', async () => {
    const gym = await createGym({ now: NOW }, { APP_CODE: openCodeLoader() })
    const { storage } = createMigratedStorage()
    const runtime = createOrganizationRuntime(gym.env, storage, () => NOW)
    const permissions: Permission[] = ['settings:manage']
    const caller: ToolCaller = { organizationId: CHAINSAW_ID, userId: KENNEDY_ID, permissions, nowIso: NOW_ISO, timezone: 'Asia/Kuala_Lumpur' }
    const check = "if (records.bookings.length > 1 || session.weekday === 0) return { refuse: program.name + ' is full.' }; return { allow: true }"
    const attempt = (sample: object) =>
      runtime.runPromise(runAppTool(caller, 'try_decision', { manifest: manifestOf(rule(check)), decision: 'book', member: { name: 'Mei', level: 'High' }, program: { name: 'Yoga' }, ...sample }))
    expect(await attempt({ session: { date: '2026-12-14', time: '09:00' } })).toEqual({ allow: true })
    expect(await attempt({ session: { date: '2026-12-13', time: '09:00' } })).toEqual({ refuse: 'Yoga is full.' })
    const records = { bookings: [{ date: '2026-12-14', session: 'session' }, { date: '2026-12-15' }] }
    expect(await attempt({ records })).toEqual({ refuse: 'Yoga is full.' })
    const asRecords = { member: { id: 'm1', name: 'Mei', values: { level: 'High' } }, program: { id: 'p1', name: 'Yoga', values: {} } }
    expect(await attempt({ ...asRecords, records: { bookings: records.bookings.map((values, index) => ({ id: `b${index}`, name: 'Mei', values })) } })).toEqual({ refuse: 'Yoga is full.' })
    const problem = await attempt({ member: { name: 'Mei', values: { shoe: 40 } } }).catch((error: unknown) => error)
    expect(problem).toMatchObject({ details: { shoe: ['is not a known field'] } })
  })
})
