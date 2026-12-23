import { afterEach, describe, expect, it } from 'bun:test'
import type { Permission, Schemas } from '@flowfokus/api'
import type { ToolCaller } from '../organization/domain/apps/define-tool.ts'
import { runAppTool } from '../organization/domain/apps/tools.ts'
import { createOrganizationRuntime } from '../organization/runtime.ts'
import { startLockers } from '../test/apps.ts'
import { openCodeLoader } from '../test/code.ts'
import { closeGyms, createGym, KENNEDY_ID, MEMBER_ID, NOW, NOW_ISO } from '../test/gym.ts'
import { CHAINSAW_ID, createMigratedStorage } from '../test/platform.ts'

afterEach(closeGyms)

type Detail = Schemas['AppDetail']
type Entry = Schemas['ObjectEntry']
type Manifest = Schemas['AppManifest']
type Page = Schemas['AppPageView']

const FLOOR = `export default {
  floor: ({ entries }) => [
    { kind: 'grid', columns: 4, items: [null, ...entries.map(({ id, values }) => ({ title: values.number, text: values.status, tone: values.status === 'Free' ? 'good' : 'warning', entry: id }))] },
  ],
}`
const withScreen = (manifest: Manifest, code: string | undefined, block: Partial<Schemas['AppScreenBlock']> = {}): Manifest => ({
  ...manifest,
  pages: [{ slug: 'floor', title: 'Floor', blocks: [{ kind: 'screen', title: 'Floor plan', object_type: 'locker', draw: 'floor', ...block }] }],
  ...(code === undefined ? {} : { code }),
})
const drawing = (body: string) => `export default { floor: ({ entries, today }) => { if (entries.length === 0) return []; ${body} } }`

async function openFloor(code = FLOOR, block: Partial<Schemas['AppScreenBlock']> = {}) {
  const asked: { id: string; input: unknown }[] = []
  const loader = openCodeLoader()
  const gym = await createGym({ now: NOW }, {
    APP_CODE: {
      get: (id, load) => ({
        getEntrypoint: (name, options) => ({
          fetch: (url, init) => {
            asked.push({ id, input: JSON.parse(init.body as string).input })
            return loader.get(id, load).getEntrypoint(name, options).fetch(url, init)
          },
        }),
      }),
    },
  })
  const { path, manifest } = await startLockers(gym)
  let revision = 1
  const draft = (next: string | undefined, uses = block) => gym.staff<Detail>('PUT', `${path}/draft`, { revision, manifest: withScreen(manifest, next, uses) })
  const release = async (next: string) => {
    expect(await draft(next)).toMatchObject({ status: 200 })
    expect(await gym.staff('POST', `${path}/apply`, { revision: revision + 1 })).toMatchObject({ status: 200 })
    revision += 2
  }
  await release(code)
  const show = async (send = gym.staff, query = '') => {
    const { status, data } = await send<Page>('GET', `/staff/app-pages/locker-rentals/floor${query}`)
    expect(status).toBe(200)
    return data.blocks[0]!.screen!
  }
  const entries = `/staff/objects/${(await show()).table.object_id}/entries`
  const add = async (values: object) => {
    const { status, data } = await gym.staff<Entry>('POST', entries, { values })
    expect(status).toBe(201)
    return data
  }
  return { gym, path, manifest, draft, release, show, add, entries, asked }
}

describe('screens that code describes', () => {
  it('draws the entries, with the actions each one offers', async () => {
    const { show, add, gym, entries } = await openFloor()
    const free = await add({ number: 'A1', status: 'Free' })
    expect(await show()).toMatchObject({
      problem: null,
      nodes: [{ kind: 'grid', columns: 4, items: [null, { title: 'A1', text: 'Free', tone: 'good', entry: free.id }] }],
      table: { title: 'Floor plan', columns: [], entries: [{ id: free.id, available_actions: ['rent'] }] },
    })
    await gym.staff('POST', `${entries}/${free.id}/actions/rent`, { values: { member: MEMBER_ID, rented_until: '2027-03-01' } })
    expect((await show()).nodes).toMatchObject([{ items: [null, { text: 'Rented', tone: 'warning' }] }])
  })

  it('gives the code only the entries of the block', async () => {
    const { show, add, asked } = await openFloor(FLOOR, { filter: { field: 'status', value: 'Free' } })
    const free = await add({ number: 'A1', status: 'Free' })
    await add({ number: 'A2', status: 'Rented', member: MEMBER_ID, rented_until: '2027-03-01' })
    expect((await show()).table.entries.map(({ id }) => id)).toEqual([free.id])
    expect(asked.at(-1)!.input).toEqual({
      records: {},
      today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      entries: [{ id: free.id, name: 'A1', values: { number: 'A1', status: 'Free' }, names: {}, actions: ['rent'] }],
    })
  })

  it('never shares a sandbox between people who may read different records', async () => {
    const { show, add, gym, asked, draft } = await openFloor()
    await add({ number: 'A1', status: 'Rented', member: MEMBER_ID, rented_until: '2027-03-01' })
    await show()
    const owner = asked.at(-1)!
    expect(owner.input).toMatchObject({ entries: [{ names: { member: expect.any(String) } }] })
    await show(gym.staffWith(['members:read']))
    expect(asked.at(-1)!.id).not.toBe(owner.id)
    await draft(`${FLOOR}\n`)
    expect((await show(gym.staffWith(['settings:manage']), '?draft=true')).table.entries).toEqual([])
    expect(asked.at(-1)!.input).toMatchObject({ entries: [] })
    expect((await gym.staffWith(['programs:read'])('GET', '/staff/app-pages/locker-rentals/floor')).status).toBe(403)
  })

  it('draws an entry with a long name', async () => {
    const { show, add } = await openFloor('export default { floor: ({ entries }) => [{ kind: "list", items: entries.map(({ id, name }) => ({ title: name, entry: id })) }] }')
    const { id } = await add({ number: 'A'.repeat(150), status: 'Free' })
    expect(await show()).toMatchObject({ problem: null, nodes: [{ items: [{ title: `${'A'.repeat(99)}…`, entry: id }] }] })
  })

  it('lists the entries when the code does not work', async () => {
    const { release, show, add, gym } = await openFloor()
    const { id } = await add({ number: 'A1', status: 'Free' })
    const nodes: Schemas['AppScreenNode'][] = [{ kind: 'list', items: [{ title: 'A1', entry: id }] }]
    const broken: [string, string][] = [
      ['throw new Error("no lockers")', 'no lockers'],
      ['return "<b>hi</b>"', 'must return a list'],
      ['return [{ kind: "html", text: "<b>hi</b>" }]', '0'],
      ['return [{ kind: "text", text: "Hi", onClick: "x" }]', 'onClick'],
      ['return [{ kind: "grid", columns: 99, items: [] }]', 'columns'],
      ['return [{ kind: "list", items: [{ title: "A1", tone: "good" }] }]', 'needs a text'],
      ['return [{ kind: "list", items: [{ title: "A9", entry: "00000000-0000-4000-9000-000000000999" }] }]', 'A9'],
      ['return [{ kind: "bars", items: [{ label: "A", value: -1 }] }]', 'value'],
      ['return [{ kind: "grid", columns: 4, items: Array(400).fill(null) }, { kind: "grid", columns: 4, items: Array(400).fill(null) }]', '600'],
      ['return Array(10).fill({ kind: "group", title: "A", items: Array(20).fill({ kind: "text", text: "B" }) })', '50 nodes'],
      ['const items = Array(400).fill({ title: "A1" }); return [{ kind: "list", items }, { kind: "group", title: "B", items: [{ kind: "list", items }] }]', '600'],
    ]
    for (const [body, reason] of broken) {
      await release(drawing(body))
      const screen = await show()
      expect(screen.nodes).toEqual(nodes)
      expect(screen.problem).toContain(reason)
    }
    const { problem } = await show(gym.staffWith(['members:read']))
    expect(problem).toBe('Ask someone who manages apps to look at it.')
  })

  it('draws every kind of part', async () => {
    const nodes: Schemas['AppScreenNode'][] = [
      { kind: 'text', text: 'Today', tone: 'warning' },
      { kind: 'stats', items: [{ label: 'Free', value: 3 }, { label: 'Next', value: 'A4' }] },
      { kind: 'group', title: 'Level 1', items: [{ kind: 'bars', items: [{ label: 'Large', value: 2.5, text: '2 of 5' }] }] },
    ]
    const { show } = await openFloor(`export default { floor: () => (${JSON.stringify(nodes)}) }`)
    expect(await show()).toMatchObject({ nodes, problem: null })
  })

  it('draws a timeline whose items open their entries', async () => {
    const { release, show, add } = await openFloor()
    const { id } = await add({ number: 'A1', status: 'Free' })
    const timeline = (item: object, hours: object = {}) =>
      drawing(`return [{ kind: "timeline", from: "09:00", to: "18:00", columns: [{ title: "Room 1", items: [{ title: "A1", start: "09:15", end: "10:45", entry: entries[0].id, ...${JSON.stringify(item)} }] }, { title: "Room 2", items: [] }], ...${JSON.stringify(hours)} }]`)
    await release(timeline({ end: '24:00' }))
    expect(await show()).toMatchObject({
      problem: null,
      nodes: [{ kind: 'timeline', columns: [{ title: 'Room 1', items: [{ start: '09:15', end: '24:00', entry: id }] }, { items: [] }] }],
    })
    const broken: [string, string][] = [
      [timeline({ start: '9:15' }), 'start'],
      [timeline({ start: '24:00' }), 'start'],
      [timeline({ end: '09:15' }), 'must end after it starts'],
      [timeline({}, { to: '08:00' }), 'must end after it starts'],
      [timeline({ tone: 'good' }), 'needs a text'],
      [timeline({ entry: '00000000-0000-4000-9000-000000000999' }), 'A1'],
      [drawing('return [{ kind: "timeline", from: "09:00", to: "18:00", columns: Array(2).fill({ title: "A", items: Array(400).fill({ title: "B", start: "09:00", end: "10:00" }) }) }]'), '600'],
    ]
    for (const [code, reason] of broken) {
      await release(code)
      expect((await show()).problem).toContain(reason)
    }
  })

  it('refuses a draft whose screen would not work', async () => {
    const { draft } = await openFloor()
    const bad: [string | undefined, Partial<Schemas['AppScreenBlock']>][] = [
      [undefined, {}],
      ['export default {}', {}],
      ['export default { floor: ({ entries }) => [{ kind: "text", text: entries[0].name }] }', {}],
      [FLOOR, { draw: 'other' }],
      [FLOOR, { object_type: 'other' }],
    ]
    for (const [code, block] of bad) expect(await draft(code, block)).toMatchObject({ status: 422, code: 'validation_failed' })
  })

  it('keeps test runs out of the sandbox that has seen real entries', async () => {
    const { show, add, gym, manifest, asked } = await openFloor()
    await add({ number: 'A1', status: 'Free' })
    await show()
    const live = asked.at(-1)!.id
    const permissions: Permission[] = ['settings:manage', 'members:read', 'members:create', 'programs:read', 'products:read']
    const { storage } = createMigratedStorage()
    const caller: ToolCaller = { organizationId: CHAINSAW_ID, userId: KENNEDY_ID, permissions, nowIso: NOW_ISO, timezone: 'Asia/Kuala_Lumpur' }
    const input = { manifest: withScreen(manifest, FLOOR), object_type: 'locker', draw: 'floor', entries: [] }
    const runtime = createOrganizationRuntime(gym.env, storage, () => NOW)
    await runtime.runPromise(runAppTool(caller, 'try_screen', input))
    const scopeOf = (id: string) => id.slice(0, id.lastIndexOf(':'))
    expect(scopeOf(live)).toStartWith(`${CHAINSAW_ID}:`)
    expect(scopeOf(asked.at(-1)!.id)).toStartWith(`${CHAINSAW_ID}:test:`)
    const objects = manifest.objects.map((object) => ({
      ...object,
      actions: object.actions!.map((action) => (action.id === 'rent' ? { ...action, code: { reads: [], sets: ['notes'] } } : action)),
    }))
    const code = 'export default { rent: () => ({ set: {} }) }'
    const sample = { manifest: { ...manifest, objects, code }, object_type: 'locker', action: 'rent', values: {}, answers: {} }
    await runtime.runPromise(runAppTool(caller, 'try_action', sample))
    expect(scopeOf(asked.at(-1)!.id)).toStartWith(`${CHAINSAW_ID}:test:`)
  })

  it('keeps the name of a screen apart from the actions', async () => {
    const { gym, path, manifest } = await openFloor()
    const objects = manifest.objects.map((object) => ({
      ...object,
      actions: object.actions!.map((action) => (action.id === 'rent' ? { ...action, code: { reads: [], sets: ['notes'] } } : action)),
    }))
    for (const app of [manifest, { ...manifest, objects }]) {
      const body = { revision: 3, manifest: withScreen(app, 'export default { rent: () => [] }', { draw: 'rent' }) }
      expect(await gym.staff('PUT', `${path}/draft`, body)).toMatchObject({ status: 422, code: 'validation_failed' })
    }
  })

  it('lets an agent try a screen without saving', async () => {
    const { gym, manifest } = await openFloor()
    const { storage } = createMigratedStorage()
    const runtime = createOrganizationRuntime(gym.env, storage, () => NOW)
    const permissions: Permission[] = ['settings:manage']
    const caller: ToolCaller = { organizationId: CHAINSAW_ID, userId: KENNEDY_ID, permissions, nowIso: NOW_ISO, timezone: 'Asia/Kuala_Lumpur' }
    const attempt = (code: string, entries: object[], draw = 'floor') =>
      runtime
        .runPromise(runAppTool(caller, 'try_screen', { manifest: withScreen(manifest, code), object_type: 'locker', draw, entries }))
        .catch((error: unknown) => error)
    const sample = [{ number: 'A1', status: 'Free' }]
    expect(await attempt(FLOOR, sample)).toEqual({
      nodes: [{ kind: 'grid', columns: 4, items: [null, { title: 'A1', text: 'Free', tone: 'good', entry: 'sample-1' }] }],
    })
    expect(await attempt(drawing('return 1'), sample)).toEqual({ problem: 'It must return a list of what to draw.' })
    expect(await attempt(FLOOR, [{ number: 5 }])).toMatchObject({ code: 'answers_invalid' })
    expect(await attempt(FLOOR, sample, 'other')).toMatchObject({ code: 'validation_failed' })
  })
})
