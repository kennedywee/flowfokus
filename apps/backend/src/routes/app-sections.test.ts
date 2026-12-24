import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { readManifest } from '../organization/domain/apps/manifest.ts'
import { openCodeLoader } from '../test/code.ts'
import { closeGyms, createGym, type Gym, LOCATION_ID, MEMBER_ID, MEMBERSHIP_PRICE_ID, NOW, PROGRAM_ID } from '../test/gym.ts'

afterEach(closeGyms)

type Manifest = Schemas['AppManifest']
type Screen = Schemas['ScreenFields']
type Panel = Schemas['AppPanel']

const PATH = '/staff/screen-fields'

const reference = (target: 'member' | 'program' | 'sale') => ({ id: target, label: target, kind: 'reference' as const, required: false, options: [], reference_target: target })
const panel = (object_type: string, target: string) => ({ title: `${object_type} of the ${target}`, object_type, reference_field: target, columns: ['name'] })

const manifestOf = (type: string): Manifest => ({
  schema_version: 1,
  name: `App ${type}`,
  icon: 'item',
  objects: [
    {
      type,
      name: type,
      fields: [{ id: 'name', label: 'Name', kind: 'text', required: true, options: [] }, reference('member'), reference('program'), reference('sale')],
    },
  ],
  pages: [{ slug: 'all', title: 'All', blocks: [{ kind: 'table', title: 'All', object_type: type, columns: ['name'] }] }],
  member_panels: [panel(type, 'member')],
  program_panels: [panel(type, 'program')],
  sale_panels: [panel(type, 'sale')],
})

async function openApp({ staff }: Gym, type: string) {
  const { data, status } = await staff<Schemas['AppDetail']>('POST', '/staff/apps', { manifest: manifestOf(type) })
  expect(status).toBe(201)
  expect((await staff('POST', `/staff/apps/${data.app.id}/apply`, { revision: 1 })).status).toBe(200)
  const page = await staff<Schemas['AppPageView']>('GET', `/staff/app-pages/${data.app.slug}/all`)
  return { id: data.app.id, entries: `/staff/objects/${page.data.blocks[0]!.table!.object_id}/entries` }
}

async function sell({ staff }: Gym) {
  const body = { member_id: MEMBER_ID, location_id: LOCATION_ID, price_id: MEMBERSHIP_PRICE_ID }
  const { data } = await staff<Schemas['Sale']>('POST', '/staff/sales', body, 'section-sale')
  return data
}

const screenOf = async ({ staff }: Gym, name: string) => (await staff<Screen[]>('GET', PATH)).data.find(({ screen }) => screen === name)!

describe('app sections on built-in screens', () => {
  it('shows the entries that point at a program and at a sale', async () => {
    const gym = await createGym()
    const { entries } = await openApp(gym, 'note')
    const sale = await sell(gym)
    const values = { name: 'Bring gloves', program: PROGRAM_ID, sale: sale.id }
    const added = await gym.staff<Schemas['ObjectEntry']>('POST', entries, { values })
    expect(added).toMatchObject({ status: 201, data: { references: { sale: { target: 'sale', id: sale.id, name: sale.number } } } })
    await gym.staff('POST', entries, { values: { name: 'Other' } })
    for (const path of [`/staff/programs/${PROGRAM_ID}`, `/staff/sales/${sale.id}`]) {
      const { data } = await gym.staff<Panel[]>('GET', `${path}/app-panels`)
      expect(data).toMatchObject([{ app_name: 'App note', table: { entries: [{ display_name: 'Bring gloves' }] } }])
      expect(data[0]!.table.entries).toHaveLength(1)
    }
    expect((await gym.staff<Panel[]>('GET', `/staff/members/${MEMBER_ID}/app-panels`)).data[0]!.table.entries).toEqual([])
    expect((await gym.staff('POST', entries, { values: { name: 'Bad', sale: PROGRAM_ID } })).status).toBe(422)
  })

  it('needs the permission of the record', async () => {
    const gym = await createGym()
    const { entries } = await openApp(gym, 'note')
    const sale = await sell(gym)
    await gym.staff('POST', entries, { values: { name: 'Secret', member: MEMBER_ID, sale: sale.id } })
    const reader = gym.staffWith(['members:read'])
    expect((await reader('GET', `/staff/sales/${sale.id}/app-panels`)).status).toBe(403)
    expect((await reader('GET', `/staff/programs/${PROGRAM_ID}/app-panels`)).status).toBe(403)
    expect((await gym.staffWith(['purchases:read'])('GET', `/staff/sales/${sale.id}/app-panels`)).status).toBe(403)
    const { data } = await reader<Panel[]>('GET', `/staff/members/${MEMBER_ID}/app-panels`)
    expect(data[0]!.table.entries[0]!.references).not.toHaveProperty('sale')
    expect((await gym.staff('GET', `/staff/sales/${PROGRAM_ID}/app-panels`)).status).toBe(404)
  })

  it('shows the sections in the order of the business', async () => {
    const gym = await createGym()
    const first = await openApp(gym, 'first')
    const second = await openApp(gym, 'second')
    const before = await screenOf(gym, 'program')
    const shown = async () => (await gym.staff<Panel[]>('GET', `/staff/programs/${PROGRAM_ID}/app-panels`)).data.map(({ app_name }) => app_name)
    expect(before.sections.map(({ app_name }) => app_name)).toEqual(expect.arrayContaining(['App first', 'App second']))
    expect(await shown()).toEqual(before.sections.map(({ app_name }) => app_name))

    const order = before.sections.map(({ key }) => key).reverse()
    const saved = await gym.staff<Screen>('PUT', `${PATH}/program`, { fields: [], section_order: order, updated_at: null })
    expect(saved.data.sections.map(({ key }) => key)).toEqual(order)
    expect(await shown()).toEqual(before.sections.map(({ app_name }) => app_name).reverse())
    expect(order.some((key) => key.startsWith(first.id)) && order.some((key) => key.startsWith(second.id))).toBe(true)

    const kept = await gym.staff<Screen>('PUT', `${PATH}/program`, { fields: [], updated_at: saved.data.updated_at })
    expect(kept.data.sections.map(({ key }) => key)).toEqual(order)
    const wrong = { fields: [], section_order: [1], updated_at: kept.data.updated_at }
    expect((await gym.staff('PUT', `${PATH}/program`, wrong)).status).toBe(422)

    expect((await gym.staff('PUT', `${PATH}/program`, { ...wrong, section_order: null })).status).toBe(422)

    await openApp(gym, 'third')
    expect((await shown()).at(-1)).toBe('App third')

    const partial = { fields: [], section_order: order.slice(1), updated_at: kept.data.updated_at }
    const after = await gym.staff<Screen>('PUT', `${PATH}/program`, partial)
    expect(after.data.sections.slice(0, 2).map(({ key }) => key)).toEqual([...order].reverse())
  })

  it('starts with the app that went live first, whatever its name is', async () => {
    const gym = await createGym()
    const later = await gym.staff<Schemas['AppDetail']>('POST', '/staff/apps', { manifest: manifestOf('alpha') })
    await openApp(gym, 'zulu')
    gym.gym.exec("UPDATE app_versions SET applied_at = '2020-01-01T00:00:00.000Z' WHERE status = 'live'")
    await gym.staff('POST', `/staff/apps/${later.data.app.id}/apply`, { revision: 1 })
    expect((await screenOf(gym, 'program')).sections.map(({ app_name }) => app_name)).toEqual(['App zulu', 'App alpha'])
  })

  it('orders two sections of the same object on their own', async () => {
    const gym = await createGym()
    const manifest = { ...manifestOf('note'), program_panels: [panel('note', 'program'), { ...panel('note', 'program'), title: 'Short list' }] }
    const { data } = await gym.staff<Schemas['AppDetail']>('POST', '/staff/apps', { manifest })
    await gym.staff('POST', `/staff/apps/${data.app.id}/apply`, { revision: 1 })
    const keys = (await screenOf(gym, 'program')).sections.map(({ key }) => key)
    expect(new Set(keys).size).toBe(2)
    await gym.staff('PUT', `${PATH}/program`, { fields: [], section_order: [...keys].reverse(), updated_at: null })
    const shown = await gym.staff<Panel[]>('GET', `/staff/programs/${PROGRAM_ID}/app-panels`)
    expect(shown.data.map(({ table }) => table.title)).toEqual(['Short list', 'note of the program'])
  })

  it('says that a draft moves a field', async () => {
    const gym = await createGym()
    const { id } = await openApp(gym, 'note')
    const manifest = manifestOf('note')
    const [object] = manifest.objects
    const moved = { ...manifest, objects: [{ ...object!, fields: [...object!.fields].reverse() }] }
    const { data } = await gym.staff<Schemas['AppDetail']>('PUT', `/staff/apps/${id}/draft`, { revision: 2, manifest: moved })
    expect(data.changes).toMatchObject([{ action: 'changed', subject: 'object', name: 'note' }])
  })

  it('refuses a section whose field points at another kind of record', async () => {
    const gym = await createGym()
    const manifest = { ...manifestOf('note'), sale_panels: [panel('note', 'program')] }
    const refused = await gym.staff('POST', '/staff/apps', { manifest })
    expect(refused).toMatchObject({ status: 422, code: 'validation_failed' })
  })
})

const VISITS = { title: 'Visits', object_type: '$bookings', reference_field: 'member', columns: ['name', 'status'], view: 'visits' }
const SOURCE = `import { Text } from "flowfokus"
export default function Visits({ entries, records, record, app }) {
  return <Text>{record.name + " " + entries.length + " " + records.members.length}</Text>
}`

describe('views on the page of a record', () => {
  const viewed = (changes: Record<string, unknown> = {}) =>
    ({ ...manifestOf('note'), member_panels: [{ ...VISITS, reads: [{ as: 'members', object_type: '$members' }], ...changes }], views: [{ id: 'visits', source: SOURCE }] }) as Manifest

  const apply = async ({ staff }: Gym, manifest: Manifest) => {
    const { data, status } = await staff<Schemas['AppDetail']>('POST', '/staff/apps', { manifest })
    expect(status).toBe(201)
    expect((await staff('POST', `/staff/apps/${data.app.id}/apply`, { revision: 1 })).status).toBe(200)
    return data.app.slug
  }

  it('gives the record, and only the entries that point at it, past ones too', async () => {
    const gym = await createGym({ now: NOW }, { APP_CODE: openCodeLoader() })
    const slug = await apply(gym, viewed())
    const { data: members } = await gym.staff<{ id: string; name: string }[]>('GET', '/staff/members')
    let seen = 0
    for (const { id, name } of members) {
      const { data } = await gym.staff<Panel[]>('GET', `/staff/members/${id}/app-panels`)
      const { view, app } = data[0]!
      expect(app).toBe(slug)
      expect(view).toMatchObject({ view: 'visits', problem: null, record: { reference_field: 'member', entry: { id, display_name: name } } })
      const [entries, others] = view!.sources
      expect(entries!.table.entries.every(({ values }) => values.member === id)).toBe(true)
      expect(others!.table.entries).toHaveLength(gym.count('members'))
      seen += entries!.table.entries.length
    }
    expect(seen).toBe(gym.count('bookings WHERE cancelled_at IS NULL AND confirmed_at IS NOT NULL AND member_id IS NOT NULL'))
    expect((await gym.staff<{ code: string }>('GET', `/staff/app-views/${slug}/visits`)).status).toBe(200)
  })

  it('leaves the section out for someone who may not read its records', async () => {
    const gym = await createGym({ now: NOW }, { APP_CODE: openCodeLoader() })
    await apply(gym, viewed())
    expect((await gym.staffWith(['members:read'])<Panel[]>('GET', `/staff/members/${MEMBER_ID}/app-panels`)).data).toEqual([])
  })

  it('refuses a section that would not work', async () => {
    const { staff } = await createGym({ now: NOW }, { APP_CODE: openCodeLoader() })
    const send = async (manifest: Manifest) => (await staff('POST', '/staff/apps', { manifest })).status
    expect(await send(viewed({ view: 'other' }))).toBe(422)
    expect(await send(viewed({ view: undefined }))).toBe(422)
    expect(await send(viewed({ object_type: '$sessions' }))).toBe(422)
    expect(await send({ ...viewed(), views: [{ id: 'visits', source: 'export default ({ record }) => record.missing.name' }] })).toBe(422)
  })

  it('previews a changed section on a record that has entries, and can take it away', async () => {
    const gym = await createGym({ now: NOW }, { APP_CODE: openCodeLoader() })
    const changes = { member_panels: viewed().member_panels, views: viewed().views }
    const { status, data } = await gym.staff<Schemas['ShapePreview']>('POST', '/staff/shape/preview', { revision: null, changes, page: 'member_panels-0' })
    expect(status).toBe(200)
    expect(data).toMatchObject({ record: { screen: 'member' }, views: [{ view: 'visits' }], page: { draft: true, blocks: [{ table: null, view: { view: 'visits' } }] } })
    expect((await gym.staff('POST', '/staff/shape/preview', { revision: null, changes, page: 'member_panels-1' })).status).toBe(404)

    const saved = await gym.staff<Schemas['Shape']>('PATCH', '/staff/shape', { revision: null, changes })
    expect(saved.data.manifest).toMatchObject({ member_panels: [{ view: 'visits' }], views: [{ id: 'visits' }] })
    const remove = { panels: [{ record: 'member', object_type: '$bookings', reference_field: 'member' }] }
    const after = await gym.staff<Schemas['Shape']>('PATCH', '/staff/shape', { revision: saved.data.revision, changes: { remove } })
    expect(after.data.manifest.member_panels).toEqual([])
    expect(after.data.manifest.views).toBeUndefined()
  })
})

describe('the checks of a section', () => {
  const view = { id: 'visits', source: 'import { Text } from "flowfokus"\nexport default function Visits({ entries }) { return <Text>{entries.length}</Text> }' }
  const section = (object_type: string) => ({ title: object_type, object_type, reference_field: 'member', columns: ['status'], view: 'visits' })
  const only = (...member_panels: ReturnType<typeof section>[]) => ({ schema_version: 1, name: 'Visits', icon: 'item', objects: [], pages: [], member_panels, views: [view] })

  it('accept an app with only a section', () => {
    expect(readManifest(only(section('$bookings')))).toMatchObject({ ok: true })
    expect(readManifest(only())).toMatchObject({ ok: false, problems: { manifest: ['has nothing in it'] } })
  })

  it('refuse one view for two kinds of records', () => {
    expect(readManifest(only(section('$bookings'), section('$sales')))).toMatchObject({
      ok: false,
      problems: { 'member_panels.1.view': ['already shows $bookings. Write another view for $sales'] },
    })
  })
})
