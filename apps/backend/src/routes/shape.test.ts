import { afterEach, describe, expect, it } from 'bun:test'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import type { Schemas } from '@flowfokus/api'
import { BLUEPRINTS } from '../organization/domain/apps/index.ts'
import { startLockers } from '../test/apps.ts'
import { call, openAssistant, use } from '../test/assistant.ts'
import { openCodeLoader } from '../test/code.ts'
import { closeGyms, createGym, type Gym, MEMBER_ID, NOW } from '../test/gym.ts'

afterEach(closeGyms)

type Shape = Schemas['Shape']
type Organization = Schemas['StaffOrganization']
type Changes = Schemas['ShapeChanges']
type AppField = Schemas['AppField']

const KINDS = BLUEPRINTS.filter(({ manifest }) => manifest.sidebar)
const BUGGY: Schemas['AppObject'] = {
  type: 'buggy',
  name: 'Buggy',
  fields: [
    { id: 'number', label: 'Number', kind: 'text', required: true, options: [] },
    { id: 'member', label: 'Player', kind: 'reference', required: false, options: [], reference_target: 'member' },
    { id: 'price', label: 'Price', kind: 'reference', required: false, options: [], reference_target: 'price' },
    { id: 'sale', label: 'Sale', kind: 'reference', required: false, options: [], reference_target: 'sale' },
  ],
}
const BUGGIES: Schemas['AppPage'] = { slug: 'buggies', title: 'Buggies', blocks: [{ kind: 'table', title: 'Buggies', object_type: 'buggy', columns: ['number'] }] }
const HANDICAP: AppField = { id: 'handicap', label: 'Handicap', kind: 'number', required: false, options: [] }
const NO_WEEKENDS = {
  decisions: [{ id: 'days', label: 'Weekday members', asked: 'booking' as const, reads: [] }],
  code: 'export default { days({ session }) { return session.weekday === 6 ? { refuse: "Not on weekends." } : { allow: true } } }',
}

const open = (env = {}) => createGym({ now: NOW }, { APP_CODE: openCodeLoader(), ...env })

function shaper({ staff }: Pick<Gym, 'staff'>) {
  const read = async () => (await staff<Shape>('GET', '/staff/shape')).data
  return {
    read,
    organization: async () => (await staff<Organization>('GET', '/staff/organization')).data,
    change: async (changes: Changes) => staff<Shape>('PATCH', '/staff/shape', { revision: (await read()).revision, changes }),
    start: async (blueprint: string | null) => staff<Shape>('POST', '/staff/shape/start', { revision: (await read()).revision, blueprint }),
    undo: async () => staff<Shape>('POST', '/staff/shape/undo', { revision: (await read()).revision }),
  }
}

const pagesOf = ({ sidebar }: Organization) => sidebar?.groups.flatMap(({ items }) => items.map(({ page, app_page: own }) => page ?? own))
const labelOf = ({ sidebar }: Organization, name: string) => sidebar?.groups.flatMap(({ items }) => items).find(({ page }) => page === name)?.label

describe('the shape of a business', () => {
  it('starts as the usual one, and a new name is live at once', async () => {
    const { read, change, organization, undo } = shaper(await open())
    expect(await read()).toMatchObject({ app_id: null, revision: null, can_undo: false, changes: [] })
    expect(await organization()).toMatchObject({ shape: { revision: null, can_undo: false, empty: false } })
    expect((await organization()).sidebar).toBeUndefined()

    const { manifest } = await read()
    const groups = manifest.sidebar!.groups.map((group) => ({ ...group, items: group.items.map((item) => (item.page === 'members' ? { ...item, label: 'Clients' } : item)) }))
    const changed = await change({ sidebar: { groups } })
    expect(changed).toMatchObject({ status: 200, data: { can_undo: true, changes: [{ action: 'changed', subject: 'sidebar' }] } })
    expect(labelOf(await organization(), 'members')).toBe('Clients')

    expect((await undo()).data).toMatchObject({ can_undo: false, changes: [] })
    expect(labelOf(await organization(), 'members')).toBeUndefined()
    expect((await undo()).status).toBe(422)
  })

  it('asks a new and empty business what it runs, until it has a shape', async () => {
    const gym = await open()
    const { organization, start } = shaper(gym)
    expect((await organization()).shape).toMatchObject({ empty: false, missing: [] })
    gym.gym.run('PRAGMA foreign_keys = OFF')
    for (const table of ['members', 'programs', 'products', 'locations']) gym.gym.run(`DELETE FROM ${table}`)
    expect((await organization()).shape).toEqual({ revision: null, can_undo: false, empty: true, missing: ['locations', 'programs', 'products', 'members'] })
    await start(null)
    expect((await organization()).shape).toMatchObject({ empty: false, can_undo: false })
  })

  it('goes back one step with each undo, also after an earlier undo', async () => {
    const { change, undo, read } = shaper(await open())
    const accent = async () => (await read()).manifest.look?.accent
    for (const color of ['blue', 'green', 'rose'] as const) await change({ look: { accent: color } })
    await undo()
    expect(await accent()).toBe('green')
    await undo()
    expect(await accent()).toBe('blue')
    await change({ look: { accent: 'violet' } })
    await undo()
    expect(await accent()).toBe('blue')
    await undo()
    expect(await accent()).toBeUndefined()
    expect((await read()).can_undo).toBe(false)
  })

  it('turns into each kind of business, from any other one, and back', async () => {
    for (const first of KINDS) {
      for (const second of KINDS) {
        const { start, undo, organization } = shaper(await open())
        expect((await start(first.key)).status).toBe(200)
        expect((await organization()).sidebar?.groups).toEqual(first.manifest.sidebar!.groups)
        if (first === second) continue
        expect((await start(second.key)).status).toBe(200)
        expect((await organization()).sidebar?.groups).toEqual(second.manifest.sidebar!.groups)
        await undo()
        expect((await organization()).sidebar?.groups).toEqual(first.manifest.sidebar!.groups)
      }
    }
  }, 120_000)

  it('refuses an app that is not a whole business', async () => {
    const { start } = shaper(await open())
    expect((await start('locker-rentals')).status).toBe(422)
    expect((await start('nothing')).status).toBe(422)
  })

  it('adds a list with its entries and puts its page in the sidebar', async () => {
    const gym = await open()
    const { change, organization, undo } = shaper(gym)
    const entries = [1, 2, 3].map((number) => ({ object_type: 'buggy', values: { number: String(number) } }))
    expect((await change({ objects: [BUGGY], pages: [BUGGIES], entries })).status).toBe(200)
    expect(pagesOf(await organization())).toContain('buggies')
    const shown = async () => (await gym.staff<Schemas['AppPageView']>('GET', '/staff/app-pages/business/buggies')).data.blocks[0]?.table?.entries.length
    expect(await shown()).toBe(3)
    expect((await change({ entries })).status).toBe(422)

    await undo()
    expect(pagesOf(await organization())).not.toContain('buggies')
    expect((await change({ objects: [BUGGY], pages: [BUGGIES] })).status).toBe(200)
    expect(await shown()).toBe(3)
  })

  it('saves nothing when one of the entries is not valid', async () => {
    const gym = await open()
    const { change, read } = shaper(gym)
    const entries = [{ object_type: 'buggy', values: { number: '1' } }, { object_type: 'buggy', values: {} }]
    expect((await change({ objects: [BUGGY], pages: [BUGGIES], entries })).status).toBe(422)
    expect((await read()).revision).toBeNull()
    expect(gym.count('apps')).toBe(0)
  })

  it('takes the pages, sections, and sidebar items of a list away with it', async () => {
    const { change, read, organization } = shaper(await open())
    const panel = { title: 'Buggies', object_type: 'buggy', reference_field: 'member', columns: ['number'] }
    await change({ objects: [BUGGY], pages: [BUGGIES], member_panels: [panel] })
    expect((await change({ remove: { objects: ['buggy'] } })).status).toBe(200)
    expect((await read()).manifest).toMatchObject({ objects: [], pages: [], member_panels: [] })
    expect(pagesOf(await organization())).not.toContain('buggies')
  })

  it('adds a field to every member, and keeps its values when it goes', async () => {
    const gym = await open()
    const { change, undo } = shaper(gym)
    await change({ record_fields: { member: [HANDICAP] } })
    const path = `/staff/screen-fields/member/${MEMBER_ID}`
    const fields = async () => (await gym.staff<Schemas['RecordFields']>('GET', path)).data
    expect((await gym.staff('PUT', path, { updated_at: null, values: { handicap: 12 } })).status).toBe(200)
    await undo()
    expect((await fields()).fields).toEqual([])
    await change({ record_fields: { member: [HANDICAP] } })
    expect((await fields()).values).toEqual({ handicap: 12 })
  })

  it('refuses an old revision, a change of nothing, and a part that would not work', async () => {
    const gym = await open()
    const { change } = shaper(gym)
    expect((await change({ look: { accent: 'blue' } })).status).toBe(200)
    expect(await gym.staff('PATCH', '/staff/shape', { revision: null, changes: { look: { accent: 'rose' } } })).toMatchObject({ status: 409, code: 'version_conflict' })
    expect((await change({ look: { accent: 'blue' } })).status).toBe(422)
    expect((await change({ pages: [BUGGIES] })).status).toBe(422)
    expect((await change({ colour: 'pink' } as never)).status).toBe(422)
    expect((await change({ decisions: NO_WEEKENDS.decisions, code: 'export default {}' })).status).toBe(422)
  })

  it('needs settings:manage', async () => {
    const { staffWith } = await open()
    const send = staffWith(['members:read'])
    expect((await send('GET', '/staff/shape')).status).toBe(403)
    expect((await send('PATCH', '/staff/shape', { revision: null, changes: {} })).status).toBe(403)
    expect((await send('POST', '/staff/shape/start', { revision: null, blueprint: null })).status).toBe(403)
    expect((await send('POST', '/staff/shape/undo', { revision: 1 })).status).toBe(403)
    expect((await send<Organization>('GET', '/staff/organization')).data.shape).toBeUndefined()
  })

  it('takes over the app that had the sidebar, and leaves other apps alone', async () => {
    const gym = await open()
    const { data } = await gym.staff<Schemas['AppDetail']>('POST', '/staff/apps', { blueprint: 'golf-club' })
    await gym.staff('POST', `/staff/apps/${data.app.id}/apply`, { revision: 1 })
    const lockers = await startLockers(gym)
    await gym.staff('POST', `${lockers.path}/apply`, { revision: 1 })
    const { read, change, undo, organization } = shaper(gym)
    expect(await read()).toMatchObject({ app_id: data.app.id, can_undo: false })
    expect((await change({ look: { navigation: 'top' } })).status).toBe(200)
    expect(await organization()).toMatchObject({ look: { navigation: 'top' }, sidebar: { app: 'golf-club' } })
    await undo()
    expect((await organization()).sidebar?.groups).toEqual(data.draft!.sidebar!.groups)
    const { data: apps } = await gym.staff<Schemas['AppSummary'][]>('GET', '/staff/apps')
    expect(apps.map(({ slug, purpose }) => [slug, purpose])).toEqual([['golf-club', 'business'], ['locker-rentals', 'app']])
    const { app_id: id, revision } = await read()
    expect((await gym.staff('POST', `/staff/apps/${id}/archive`, { revision })).status).toBe(422)
  })
})

describe('the assistant and the shape', () => {
  const start = async (...answers: Parameters<typeof use>[]) => {
    const opened = await openAssistant([...answers.map((blocks) => use(...blocks)), fauxAssistantMessage('Done.')], { env: { APP_CODE: openCodeLoader() } })
    return { ...opened, ...shaper(opened.gym) }
  }
  const cardOf = ({ messages }: Schemas['AssistantChat']) => messages.find(({ change }) => change)?.change

  it('starts the first shape at once, with a way back', async () => {
    const { ask, read, organization } = await start([call('start_shape', { blueprint: 'golf-club' })])
    const card = cardOf(await ask('I run a golf club'))
    expect(card).toMatchObject({ state: 'done', shape_revision: (await read()).revision })
    expect(pagesOf(await organization())).toContain('tee_sheet')
  })

  it('makes a safe change at once, and asks before one that can refuse a booking', async () => {
    const { gym, ask, read } = await start(
      [call('change_shape', { changes: { record_fields: { member: [HANDICAP] } } })],
      [call('change_shape', { changes: NO_WEEKENDS as never })],
    )
    const chat = await ask('Weekday members cannot play at weekends')
    const [safe, risky] = chat.messages.flatMap(({ change }) => (change ? [change] : []))
    expect(safe).toMatchObject({ state: 'done', facts: [{ label: 'Changes', value: 'Added field Handicap in Member' }] })
    expect(risky).toMatchObject({ state: 'waiting' })
    expect(risky?.facts).toContainEqual({ label: 'Can refuse a booking or a sale', value: 'Weekday members', before: null })
    expect((await read()).manifest.decisions).toBeUndefined()

    const confirmed = await gym.staff<Schemas['AssistantChat']>('POST', `/staff/assistant/chats/${chat.id}/changes/${risky!.id}/confirm`)
    expect(confirmed.status).toBe(200)
    const shape = await read()
    expect(shape.manifest.decisions).toHaveLength(1)
    expect(confirmed.data.messages.map(({ change }) => change?.shape_revision)).toContain(shape.revision!)
  })

  it('asks before a change that records a sale', async () => {
    const rent = { id: 'rent', label: 'Rent', asks: ['member', 'price'], sets: [], sale: { price: 'price', member: 'member', sale: 'sale' } }
    const changes = { objects: [{ ...BUGGY, actions: [rent] }], pages: [BUGGIES] }
    const { ask, read } = await start([call('change_shape', { changes: changes as never })])
    expect(cardOf(await ask('Renting a buggy costs RM 80'))).toMatchObject({ state: 'waiting' })
    expect((await read()).revision).toBeNull()
  })
})
