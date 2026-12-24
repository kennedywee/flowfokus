import { afterEach, describe, expect, it } from 'bun:test'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import type { Schemas } from '@flowfokus/api'
import { BLUEPRINTS } from '../organization/domain/apps/index.ts'
import { listChangedPages, listRisks, mergeChanges, readChanges, USUAL } from '../organization/domain/apps/shape-changes.ts'
import { startLockers } from '../test/apps.ts'
import { call, openAssistant, use } from '../test/assistant.ts'
import { openCodeLoader } from '../test/code.ts'
import { closeGyms, createGym, type Gym, MEMBER_ID, NOW, PROGRAM_ID } from '../test/gym.ts'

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

function clear({ gym }: Pick<Gym, 'gym'>) {
  gym.run('PRAGMA foreign_keys = OFF')
  for (const table of ['members', 'programs', 'products', 'locations']) gym.run(`DELETE FROM ${table}`)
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
    clear(gym)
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

  it('turns the automations of a list on, and off again with undo', async () => {
    const gym = await open()
    const { change, undo } = shaper(gym)
    const status: AppField = { id: 'status', label: 'Status', kind: 'choice', required: false, options: ['Ready'] }
    const ready = { id: 'ready', label: 'Ready', asks: [], sets: [{ field: 'status', value: 'Ready' }] }
    const automated = { ...BUGGY, fields: [...BUGGY.fields, status], actions: [ready], automations: [{ id: 'new', start: { kind: 'added' as const }, action: 'ready' }] }
    const on = () => gym.count('automations WHERE archived_at IS NULL AND app_id IS NOT NULL')
    expect((await change({ objects: [automated], pages: [BUGGIES] })).status).toBe(200)
    expect(on()).toBe(1)
    await undo()
    expect(on()).toBe(0)
    expect((await change({ objects: [automated], pages: [BUGGIES] })).status).toBe(200)
    expect(on()).toBe(1)
    expect((await change({ remove: { objects: ['buggy'] } })).status).toBe(200)
    expect(on()).toBe(0)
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

  it('names the part of an incomplete change that is wrong', async () => {
    const { change } = shaper(await open())
    const parts = [
      [{ pages: [{ slug: 'buggies', title: 'Buggies' }] }, 'pages.0.blocks'],
      [{ pages: [{ ...BUGGIES, blocks: [null] }] }, 'pages.0.blocks.0'],
      [{ pages: [{ ...BUGGIES, blocks: [{ kind: 'screen', title: 'Buggies', object_type: '$members', draw: 'buggies', reads: 'all' }] }] }, 'pages.0.blocks.0.reads'],
      [{ sidebar: {} }, 'sidebar.groups'],
      [{ sidebar: { groups: [{ label: 'Catalog' }] } }, 'sidebar.groups.0.items'],
      [{ sidebar: { groups: [{ items: [null] }] } }, 'sidebar.groups.0.items.0'],
      [{ decisions: [{ id: 'days', label: 'Days', asked: 'booking', reads: [null] }] }, 'decisions.0.reads.0'],
    ] as const
    for (const [changes, path] of parts) {
      expect(await change(changes as never)).toMatchObject({ status: 422, code: 'validation_failed' })
      expect(readChanges(changes)).toMatchObject({ ok: false, problems: { [path]: [expect.any(String)] } })
    }
  })

  it('takes the code away with the last part that uses it', async () => {
    const { change, read } = shaper(await open())
    expect((await change(NO_WEEKENDS)).status).toBe(200)
    expect((await change({ remove: { decisions: ['days'] } })).status).toBe(200)
    expect((await read()).manifest).not.toHaveProperty('code')
    expect((await read()).manifest).not.toHaveProperty('decisions')
  })

  it('keeps the order of fields when all of them are sent', async () => {
    const gym = await open()
    const { change, read } = shaper(gym)
    const field = (id: string): AppField => ({ ...HANDICAP, id, label: id })
    const ids = async () => (await read()).manifest.record_fields?.member?.map(({ id }) => id)
    await change({ record_fields: { member: [field('a'), field('b'), field('c')] } })
    expect((await change({ record_fields: { member: [field('c'), field('a'), field('b')] } })).status).toBe(200)
    expect(await ids()).toEqual(['c', 'a', 'b'])
    const { data } = await gym.staff<Schemas['RecordFields']>('GET', `/staff/screen-fields/member/${MEMBER_ID}`)
    expect(data.fields.map(({ id }) => id)).toEqual(['c', 'a', 'b'])

    await change({ record_fields: { member: [field('b'), field('d'), field('c')] }, remove: { record_fields: [{ record: 'member', id: 'a' }] } })
    expect(await ids()).toEqual(['b', 'd', 'c'])
    await change({ record_fields: { member: [{ ...field('d'), label: 'New name' }] } })
    expect(await ids()).toEqual(['b', 'd', 'c'])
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
  const startWith = async (onRun: () => void, ...answers: Parameters<typeof use>[]) => {
    const opened = await openAssistant([...answers.map((blocks) => use(...blocks)), fauxAssistantMessage('Done.')], { env: { APP_CODE: openCodeLoader(onRun) } })
    return { ...opened, ...shaper(opened.gym) }
  }
  const start = (...answers: Parameters<typeof use>[]) => startWith(() => {}, ...answers)
  const cardOf = ({ messages }: Schemas['AssistantChat']) => messages.find(({ change }) => change)?.change

  it('starts the shape of an empty business at once', async () => {
    const { gym, ask, read, organization } = await start([call('start_shape', { blueprint: 'golf-club' })])
    clear(gym)
    const card = cardOf(await ask('I run a golf club'))
    expect(card).toMatchObject({ state: 'done', shape_revision: (await read()).revision })
    expect(pagesOf(await organization())).toContain('tee_sheet')
  })

  it('asks before the first shape of a business that has records', async () => {
    const { ask, read } = await start([call('start_shape', { blueprint: 'gym' })])
    const card = cardOf(await ask('I run a gym'))
    expect(card).toMatchObject({ state: 'waiting' })
    expect(card?.facts).toContainEqual({ label: 'Can refuse a booking or a sale', value: 'Induction check', before: null })
    expect((await read()).revision).toBeNull()
  })

  it('does not start a shape at once when a record arrives while the code is checked', async () => {
    let arrive = () => {}
    const { gym, ask, read } = await startWith(() => arrive(), [call('start_shape', { blueprint: 'gym' })])
    gym.gym.run('CREATE TABLE kept AS SELECT * FROM members')
    clear(gym)
    arrive = () => gym.gym.run('INSERT OR IGNORE INTO members SELECT * FROM kept')
    await ask('I run a gym')
    expect((await read()).revision).toBeNull()
  })

  it('asks before a change to a field that a check reads', async () => {
    const remove = { record_fields: [{ record: 'program', id: 'needs_induction' }] }
    const { gym, ask, read, start: begin } = await start(
      [call('change_shape', { changes: { record_fields: { member: [HANDICAP] } } })],
      [call('change_shape', { changes: { remove } as never })],
    )
    expect((await begin('gym')).status).toBe(200)
    const chat = await ask('Programs do not need an induction')
    const [safe, risky] = chat.messages.flatMap(({ change }) => (change ? [change] : []))
    expect(safe).toMatchObject({ state: 'done' })
    expect(risky).toMatchObject({ state: 'waiting' })
    expect(risky?.facts).toContainEqual({ label: 'Can refuse a booking or a sale', value: 'Induction check', before: null })
    expect((await read()).manifest.record_fields?.program).toHaveLength(1)
    expect(gym.count('apps')).toBe(1)
  })

  it('asks before a screen with new code goes live', async () => {
    const page = { slug: 'wall', title: 'Wall', blocks: [{ kind: 'view', title: 'Member wall', object_type: '$members', view: 'wall' }] }
    const views = [{ id: 'wall', source: 'import { Text } from "flowfokus"\nexport default ({ entries }) => <Text>{entries.length}</Text>' }]
    const { gym, ask, read } = await start([call('change_shape', { changes: { pages: [page], views } as never })])
    const chat = await ask('Show my members as a wall')
    const [change] = chat.messages.flatMap(({ change: made }) => (made ? [made] : []))
    expect(change).toMatchObject({ state: 'waiting', preview_pages: [{ slug: 'wall', title: 'Wall' }] })
    const path = `/staff/assistant/chats/${chat.id}/changes/${change!.id}`
    const { status, data } = await gym.staff<Schemas['ShapePreview']>('GET', `${path}/preview/wall`)
    expect(status).toBe(200)
    expect(data).toMatchObject({ app: null, page: { title: 'Wall', draft: true, blocks: [{ view: { view: 'wall', sources: [{ as: 'entries' }] } }] }, views: [{ view: 'wall' }] })
    expect(data.page.blocks[0]?.view?.sources[0]?.table.entries.length).toBe(gym.count('members'))
    expect((await gym.staff('GET', `${path}/preview/other`)).status).toBe(409)
    expect((await gym.staffWith(['members:read'])('GET', `${path}/preview/wall`)).status).toBe(403)
    const dismissed = await gym.staff<Schemas['AssistantChat']>('POST', `${path}/dismiss`)
    expect(dismissed.data.messages.find(({ change: made }) => made)?.change?.preview_pages).toBeUndefined()
    expect((await gym.staff('GET', `${path}/preview/wall`)).status).toBe(409)
    expect(change?.facts).toContainEqual({ label: 'Screens with new code', value: 'Member wall', before: null })
    expect((await read()).manifest.views).toBeUndefined()
  })

  it('previews a page with the entries that a change adds, and saves nothing', async () => {
    const { gym } = await start()
    const changes = {
      objects: [{ type: 'buggy', name: 'Buggy', fields: [{ id: 'number', label: 'Number', kind: 'text', required: true, options: [] }] }],
      pages: [{ slug: 'buggies', title: 'Buggies', blocks: [{ kind: 'table', title: 'Buggies', object_type: 'buggy', columns: ['number'] }] }],
      entries: [{ object_type: 'buggy', values: { number: '1' } }, { object_type: 'buggy', values: { number: '2' } }],
    }
    const { status, data } = await gym.staff<Schemas['ShapePreview']>('POST', '/staff/shape/preview', { revision: null, changes, page: 'buggies' })
    expect(status).toBe(200)
    expect(data.page.blocks[0]?.table?.entries.map(({ display_name: name }) => name)).toEqual(['1', '2'])
    expect(gym.count('apps')).toBe(0)
    expect(gym.count('metaobject_entries')).toBe(0)
    expect((await gym.staff('POST', '/staff/shape/preview', { revision: 4, changes, page: 'buggies' })).status).toBe(409)
  })

  it('shows a public page to the person before everyone can see it', async () => {
    const [number, member] = BUGGY.fields
    const course: AppField = { id: 'class', label: 'Class', kind: 'reference', required: false, options: [], reference_target: 'program' }
    const page = { slug: 'fleet', title: 'Buggies', object_type: 'buggy', columns: ['class'], view: 'fleet', own_entries: { member_field: 'member', columns: ['number'] } }
    const changes = {
      objects: [{ ...BUGGY, fields: [number!, member!, course] }],
      site_pages: [page],
      views: [{ id: 'fleet', source: 'import { Text } from "flowfokus"\nexport default ({ entries, own }) => <Text>{entries.length + own.length}</Text>' }],
      entries: [{ object_type: 'buggy', values: { number: '1', member: MEMBER_ID, class: PROGRAM_ID } }],
    }
    const { gym, ask, read } = await start([call('change_shape', { changes: changes as never })])
    gym.gym.exec('UPDATE programs SET published = 1')
    const chat = await ask('Show my buggies on the site')
    const card = cardOf(chat)
    expect(card).toMatchObject({ state: 'waiting', preview_pages: [{ slug: 'site_pages-0', title: 'Public page · Buggies' }] })
    expect(card?.facts).toContainEqual({ label: 'Everyone can see', value: 'Buggies', before: null })
    const { data } = await gym.staff<Schemas['ShapePreview']>('GET', `/staff/assistant/chats/${chat.id}/changes/${card!.id}/preview/site_pages-0`)
    const view = data.page.blocks[0]?.view
    const { name } = gym.gym.query('SELECT name FROM programs WHERE id = ?').get(PROGRAM_ID) as { name: string }
    expect(view).toMatchObject({ public: true, sources: [{ table: { entries: [{ display_name: '', values: { class: name }, available_actions: [] }] } }] })
    expect(JSON.stringify(view)).not.toContain(MEMBER_ID)

    await gym.staff('POST', `/staff/assistant/chats/${chat.id}/changes/${card!.id}/confirm`)
    const { manifest } = await read()
    expect(manifest.site_pages).toMatchObject([{ slug: 'fleet', view: 'fleet' }])
    const views = [{ id: 'fleet', source: 'import { Text } from "flowfokus"\nexport default () => <Text>New</Text>' }]
    expect(listRisks(manifest, mergeChanges(manifest, { views }))).toContainEqual({ label: 'Everyone can see', value: 'Buggies' })
    expect(mergeChanges(manifest, { remove: { site_pages: ['fleet'] } }).site_pages).toBeUndefined()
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

  it('hears when a person undid its change, or brought it back', async () => {
    const answers = [
      use(call('change_shape', { changes: { record_fields: { member: [HANDICAP] } } })),
      use(call('change_shape', { changes: NO_WEEKENDS as never })),
      ...['Prepared.', 'Live.', 'Hello.', 'It is off.', 'Still off.', 'It is on.'].map((text) => fauxAssistantMessage(text)),
    ]
    const { gym, ask, settle, seen } = await openAssistant(answers, { env: { APP_CODE: openCodeLoader() } })
    const { read, change, undo } = shaper(gym)
    const next = async (text: string) => {
      const sent = await gym.staff('POST', `/staff/assistant/chats/${chat.id}/messages`, { text })
      expect(sent.status).toBe(201)
      await settle(chat.id)
      return seen.at(-1)!.slice(seen.at(-2)!.length - 2)
    }
    const chat = await ask('Add a handicap, and no weekends')
    const risky = chat.messages.flatMap(({ change: made }) => (made?.state === 'waiting' ? [made] : []))[0]!
    await gym.staff('POST', `/staff/assistant/chats/${chat.id}/changes/${risky.id}/confirm`)
    await settle(chat.id)

    expect(await next('Hello')).not.toContain('undid')
    await undo()
    const undone = await next('Is it on?')
    expect(undone).toContain('a person undid it')
    expect(undone).toContain('Weekday members')
    expect(undone).not.toContain('Added field Handicap')
    await change({ look: { accent: 'blue' } })
    expect(await next('And now?')).not.toContain('undid')

    const { app_id: id, revision } = await read()
    await gym.staff('POST', `/staff/apps/${id}/restore`, { revision, version: 3 })
    expect(await next('Now?')).toContain('restored a version from after this change')
  })

  it('asks before a change that records a sale', async () => {
    const rent = { id: 'rent', label: 'Rent', asks: ['member', 'price'], sets: [], sale: { price: 'price', member: 'member', sale: 'sale' } }
    const changes = { objects: [{ ...BUGGY, actions: [rent] }], pages: [BUGGIES] }
    const { ask, read } = await start([call('change_shape', { changes: changes as never })])
    expect(cardOf(await ask('Renting a buggy costs RM 80'))).toMatchObject({ state: 'waiting' })
    expect((await read()).revision).toBeNull()
  })

  it('previews the pages that show a changed list, after the pages that change', () => {
    const before = mergeChanges(USUAL, { objects: [BUGGY], pages: [BUGGIES] } as never)
    const rent = { id: 'rent', label: 'Rent', asks: [], sets: [] }
    const page = { ...BUGGIES, slug: 'other', title: 'Other' }
    const after = mergeChanges(before, { objects: [{ ...BUGGY, actions: [rent] }], pages: [page] } as never)
    expect(listChangedPages(before, after).map(({ slug }) => slug)).toEqual(['other', BUGGIES.slug])
    expect(listChangedPages(after, after)).toEqual([])
  })
})

describe('the data that a check reads', () => {
  const field = (id: string, more: Partial<AppField> = {}): AppField => ({ ...HANDICAP, id, label: id, ...more })
  const level = (options: string[]) => field('level', { kind: 'choice', options })
  const shapeWith = (member: AppField[], buggy = BUGGY): Schemas['AppManifest'] => ({
    ...USUAL,
    objects: [buggy],
    record_fields: { member },
    decisions: [{ id: 'days', label: 'Days', asked: 'booking', reads: [{ as: 'buggies', object_type: 'buggy' }] }],
    code: 'export default { days({ member }) { return { allow: member.values.level === "Pro" || member.values.paid } } }',
  })
  const before = shapeWith([level(['New', 'Pro']), HANDICAP])

  it.each([
    ['a field goes', shapeWith([HANDICAP]), true],
    ['a choice goes', shapeWith([level(['New']), HANDICAP]), true],
    ['a field arrives that the code names', shapeWith([level(['New', 'Pro']), HANDICAP, field('paid')]), true],
    ['a field of a list goes', shapeWith([level(['New', 'Pro']), HANDICAP], { ...BUGGY, fields: BUGGY.fields.filter(({ id }) => id !== 'member') }), true],
    ['another field arrives', shapeWith([level(['New', 'Pro']), HANDICAP, field('shirt')]), false],
    ['a field gets a new name and place', shapeWith([{ ...HANDICAP, label: 'Index' }, level(['New', 'Pro', 'Coach'])]), false],
  ])('needs a person or not when %s', (_name, after, risky) => {
    expect(listRisks(before, after)).toEqual(risky ? [{ label: 'Can refuse a booking or a sale', value: 'Days' }] : [])
  })
})
