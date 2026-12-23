import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { BLUEPRINTS } from '../organization/domain/apps/index.ts'
import { openCodeLoader } from '../test/code.ts'
import { closeGyms, createGym, LOCATION_ID, MEMBER_ID, MEMBERSHIP_PRICE_ID, NOW, OCCURRENCE_ID, PROGRAM_ID, recordSale, sellMembership } from '../test/gym.ts'

afterEach(closeGyms)

type Detail = Schemas['AppDetail']
type Entry = Schemas['ObjectEntry']
type Page = Schemas['AppPageView']
type Organization = Schemas['StaffOrganization']
type Fields = Schemas['RecordFields']

async function setUp(blueprint: string, onRun?: (id: string | null) => void) {
  const gym = await createGym({ now: NOW }, { APP_CODE: openCodeLoader(onRun) })
  const started = await gym.staff<Detail>('POST', '/staff/apps', { blueprint })
  expect(started.status).toBe(201)
  const { slug, id } = started.data.app
  expect((await gym.staff('POST', `/staff/apps/${id}/apply`, { revision: 1 })).status).toBe(200)
  const page = async (name: string, send = gym.staff) => (await send<Page>('GET', `/staff/app-pages/${slug}/${name}`)).data
  const describeRecord = async (kind: string, recordId: string, values: object) => {
    const path = `/staff/screen-fields/${kind}/${recordId}`
    const { data } = await gym.staff<Fields>('GET', path)
    const saved = await gym.staff<Fields>('PUT', path, { updated_at: data.updated_at, values: { ...data.values, ...values } })
    expect(saved.status).toBe(200)
  }
  const { entitlementId } = await sellMembership(gym)
  const book = () => gym.staff('POST', '/staff/bookings', { member_id: MEMBER_ID, occurrence_id: OCCURRENCE_ID, entitlement_id: entitlementId })
  const objectOf = (view: Page, name: string) => view.blocks.find(({ table }) => table?.object_name === name)!.table!.object_id
  return { gym, id, page, describeRecord, book, objectOf }
}

const nodesOf = ({ blocks }: Page) => {
  const screen = blocks.find((block) => block.screen)!.screen!
  expect(screen.problem).toBeNull()
  return JSON.stringify(screen.nodes)
}

describe('ready-made setups', () => {
  it('all apply, and every page of each one works', async () => {
    for (const { key, manifest } of BLUEPRINTS) {
      const { gym, page } = await setUp(key)
      for (const { slug } of manifest.pages) {
        for (const { metric, table, screen } of (await page(slug)).blocks) {
          expect(metric ?? table ?? screen).not.toBeNull()
          if (screen) expect(screen.problem).toBeNull()
        }
      }
      const { data } = await gym.staff<Organization>('GET', '/staff/organization')
      expect(data.sidebar?.groups).toEqual(manifest.sidebar?.groups)
    }
  })

  it('turns the shell into a fighting gym', async () => {
    const { gym, page, describeRecord, book, objectOf } = await setUp('fighting-gym')
    await describeRecord('program', PROGRAM_ID, { lowest_belt: 'Blue', sparring: true })
    expect(await book()).toMatchObject({ status: 422, code: 'booking_not_allowed' })
    expect(gym.count('bookings WHERE cancelled_at IS NULL')).toBe(0)

    const entries = `/staff/objects/${objectOf(await page('gradings'), 'Grading')}/entries`
    const grading = { name: 'Winter grading', member: MEMBER_ID, new_belt: 'Blue', result: 'Planned' }
    const { data: planned } = await gym.staff<Entry>('POST', entries, { values: grading })
    const passed = await gym.staff<Entry>('POST', `${entries}/${planned.id}/actions/pass`, { values: {} })
    expect(passed).toMatchObject({ status: 200, data: { values: { result: 'Passed' } } })
    expect((await gym.staff<Fields>('GET', `/staff/screen-fields/member/${MEMBER_ID}`)).data.values.belt).toBe('Blue')
    expect((await book()).code).toBe('booking_not_allowed')

    await describeRecord('member', MEMBER_ID, { medical_until: '2030-01-01' })
    expect((await book()).status).toBe(201)
    expect((await book()).status).toBe(200)
    expect(nodesOf(await page('fighters'))).toContain('Blue (1)')
  })

  it('turns the shell into a golf club', async () => {
    const { gym, page, describeRecord, book, objectOf } = await setUp('golf-club')
    await describeRecord('program', PROGRAM_ID, { course: true, highest_handicap: 28 })
    await describeRecord('member', MEMBER_ID, { playing_rights: 'Social', handicap: 12.4 })
    expect((await book()).code).toBe('booking_not_allowed')
    await describeRecord('member', MEMBER_ID, { playing_rights: 'Full' })
    expect((await book()).status).toBe(201)
    const { data: member } = await gym.staff<{ name: string }>('GET', `/staff/members/${MEMBER_ID}`)
    expect(nodesOf(await page('tee_sheet'))).toContain(member.name)

    const buggies = `/staff/objects/${objectOf(await page('buggies'), 'Buggy')}/entries`
    const { data: buggy } = await gym.staff<Entry>('POST', buggies, { values: { number: '1', status: 'In' } })
    const rent = (send = gym.staff, body: object = { location_id: LOCATION_ID }) =>
      send<Entry>('POST', `${buggies}/${buggy.id}/actions/rent`, { values: { member: MEMBER_ID, price: MEMBERSHIP_PRICE_ID }, ...body })
    const before = gym.count('sales')
    expect((await rent(gym.staffWith(['members:read', 'members:create', 'products:read']))).status).toBe(403)
    expect((await rent(gym.staff, { location_id: crypto.randomUUID() })).status).toBeGreaterThanOrEqual(400)
    expect(gym.count('sales')).toBe(before)
    const rented = await rent()
    expect(rented).toMatchObject({ status: 200, data: { values: { status: 'Out' }, references: { sale: { target: 'sale' } } } })
    expect(gym.count('sales')).toBe(before + 1)
    expect((await rent()).code).toBe('action_unavailable')

    const scores = `/staff/objects/${objectOf(await page('competitions'), 'Score')}/entries`
    const { data: score } = await gym.staff<Entry>('POST', scores, { values: { competition: 'Medal', member: MEMBER_ID, played_on: '2026-12-14' } })
    const entered = await gym.staff<Entry>('POST', `${scores}/${score.id}/actions/enter_score`, { values: { gross: 85 } })
    expect(entered.data.values).toMatchObject({ gross: 85, net: 73, played_handicap: 12.4 })
    expect(nodesOf(await page('competitions'))).toContain('Net 73, gross 85')
  })

  it('never runs an action that reads members in one sandbox for people who see different things', async () => {
    const ids: (string | null)[] = []
    const { gym, page, describeRecord, objectOf } = await setUp('golf-club', (id) => ids.push(id))
    await describeRecord('member', MEMBER_ID, { handicap: 12 })
    const scores = `/staff/objects/${objectOf(await page('competitions'), 'Score')}/entries`
    const { data: score } = await gym.staff<Entry>('POST', scores, { values: { competition: 'Medal', member: MEMBER_ID, played_on: '2026-12-14' } })
    ids.length = 0
    for (const send of [gym.staff, gym.staffWith(['members:read', 'members:create'])]) {
      expect((await send('POST', `${scores}/${score.id}/actions/enter_score`, { values: { gross: 85 } })).status).toBe(200)
    }
    expect(new Set(ids).size).toBe(2)
  })

  it('turns the shell into a spa', async () => {
    const { page, describeRecord, book } = await setUp('spa')
    await describeRecord('program', PROGRAM_ID, { needs_health_check: true })
    expect((await book()).code).toBe('booking_not_allowed')
    await describeRecord('member', MEMBER_ID, { health_checked_on: '2025-01-01' })
    expect((await book()).code).toBe('booking_not_allowed')
    await describeRecord('member', MEMBER_ID, { health_checked_on: '2026-12-01', pressure: 'Firm' })
    expect((await book()).status).toBe(201)
    nodesOf(await page('today'))
  })

  it('plans the treatments of a spa by room', async () => {
    const { gym, page, describeRecord, book, objectOf } = await setUp('spa')
    const plan = async () => {
      const { problem, nodes } = (await page('today')).blocks[1]!.screen!
      expect(problem).toBeNull()
      return nodes
    }
    expect(await plan()).toEqual([{ kind: 'text', text: 'No treatments today.' }])
    const rooms = `/staff/objects/${objectOf(await page('rooms'), 'Room')}/entries`
    for (const values of [{ name: 'Lotus', status: 'Ready' }, { name: 'Orchid', status: 'Ready' }, { name: 'Attic', status: 'Closed' }]) {
      expect((await gym.staff('POST', rooms, { values })).status).toBe(201)
    }
    gym.gym.exec(`UPDATE occurrences SET starts_at = '2026-12-14T08:00:00.000Z', ends_at = '2026-12-14T09:30:00.000Z' WHERE id = '${OCCURRENCE_ID}'`)
    const session = { start: '16:00', end: '17:30', entry: OCCURRENCE_ID }
    expect(await plan()).toMatchObject([{ kind: 'timeline', columns: [
      { title: 'Lotus', items: [] },
      { title: 'Orchid', items: [] },
      { title: 'No room', items: [{ ...session, text: 'Free' }] },
    ] }])
    await describeRecord('program', PROGRAM_ID, { room: 'Orchid' })
    expect((await book()).status).toBe(201)
    const { data: member } = await gym.staff<{ name: string }>('GET', `/staff/members/${MEMBER_ID}`)
    expect(await plan()).toMatchObject([{ columns: [{ title: 'Lotus', items: [] }, { title: 'Orchid', items: [{ ...session, text: member.name }] }] }])
    gym.gym.exec(`UPDATE occurrences SET ends_at = '2026-12-14T17:00:00.000Z' WHERE id = '${OCCURRENCE_ID}'`)
    expect(await plan()).toMatchObject([{ columns: [{}, { items: [{ start: '16:00', end: '24:00' }] }] }])
  })

  it('shows the care notes of a booked client in a business with very many members', async () => {
    const { gym, page, describeRecord, book } = await setUp('spa')
    gym.gym.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 600)
      INSERT INTO members (id, organization_id, name, email, created_at, updated_at)
      SELECT 'crowd-' || i, organization_id, 'AAA ' || i, 'crowd' || i || '@example.com', created_at, updated_at FROM n, members WHERE id = '${MEMBER_ID}'`)
    await describeRecord('member', MEMBER_ID, { avoid: 'Left shoulder' })
    expect((await book()).status).toBe(201)
    gym.gym.exec(`UPDATE occurrences SET starts_at = '2026-12-14T08:00:00.000Z', ends_at = '2026-12-14T09:00:00.000Z' WHERE id = '${OCCURRENCE_ID}'`)
    expect(nodesOf(await page('today'))).toContain('Avoid: Left shoulder')
  })

  it('leaves a page out of the sidebar when the person can read no part of it', async () => {
    const { gym } = await setUp('golf-club')
    const pagesFor = async (send: typeof gym.staff) => (await send<Organization>('GET', '/staff/organization')).data.apps![0]!.pages.map(({ slug }) => slug)
    expect(await pagesFor(gym.staff)).toEqual(['tee_sheet', 'buggies', 'competitions'])
    expect(await pagesFor(gym.staffWith(['members:read']))).toEqual(['buggies', 'competitions'])
  })

  it('turns the shell into a Pilates studio and a gym', async () => {
    const pilates = await setUp('pilates-studio')
    await pilates.describeRecord('program', PROGRAM_ID, { level: 'Advanced' })
    expect((await pilates.book()).code).toBe('booking_not_allowed')
    await pilates.describeRecord('member', MEMBER_ID, { level: 'Advanced' })
    expect((await pilates.book()).status).toBe(201)

    const gym = await setUp('gym')
    await gym.describeRecord('program', PROGRAM_ID, { needs_induction: true })
    expect((await gym.book()).code).toBe('booking_not_allowed')
    await gym.describeRecord('member', MEMBER_ID, { induction_on: '2026-12-01' })
    expect((await gym.book()).status).toBe(201)
    expect(nodesOf(await gym.page('renewals'))).toContain('"value":1')
  })

  it('counts the money that a member owes in the right unit', async () => {
    const { gym, id } = await setUp('gym')
    await recordSale(gym)
    const { data } = await gym.staff<Detail>('GET', `/staff/apps/${id}`)
    const manifest = {
      ...data.live!,
      pages: [
        { slug: 'money', title: 'Money', blocks: [
          { kind: 'table', title: 'Sales', object_type: '$sales', columns: ['number', 'member', 'product', 'total', 'owes', 'status'] },
          { kind: 'table', title: 'Members', object_type: '$members', columns: ['name', 'owes'] },
          { kind: 'screen', title: 'Renewals', object_type: '$members', draw: 'renewals' },
        ] },
      ],
      sidebar: undefined,
    }
    expect((await gym.staff('PUT', `/staff/apps/${id}/draft`, { revision: 2, manifest })).status).toBe(200)
    expect((await gym.staff('POST', `/staff/apps/${id}/apply`, { revision: 3 })).status).toBe(200)
    const [sales, members] = (await gym.staff<Page>('GET', '/staff/app-pages/gym/money')).data.blocks
    const { data: listed } = await gym.staff<Schemas['Sale'][]>('GET', '/staff/sales')
    const total = listed[0]!.total_minor / 100
    expect(sales!.table).toMatchObject({ record: 'sale', object_id: null, actions: [] })
    expect(sales!.table!.entries.map(({ values }) => [values.total, values.owes, values.status, values.delivered])).toEqual(
      expect.arrayContaining([
        [total, total, 'Unpaid', false],
        [total, 0, 'Paid', true],
      ]),
    )
    expect(sales!.table!.entries[0]!.values.product).toBe(listed[0]!.line_items[0]!.product_name)
    expect(members!.table!.entries.find(({ id: member }) => member === MEMBER_ID)!.values.owes).toBe(total)

    const [hidden, shown, screen] = (await gym.staffWith(['members:read'])<Page>('GET', '/staff/app-pages/gym/money')).data.blocks
    expect(hidden).toEqual({ metric: null, table: null, screen: null })
    expect(shown!.table!.entries.every(({ values }) => values.owes === undefined)).toBe(true)
    expect(screen!.screen).not.toBeNull()
  })
})
