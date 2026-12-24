import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { ORGANIZATION_HEADER } from '../gateway/claims.ts'
import { readManifest } from '../organization/domain/apps/manifest.ts'
import { openLockers } from '../test/apps.ts'
import { openCodeLoader } from '../test/code.ts'
import { addMembers, closeGyms, createGym, type Gym, NOW, PROGRAM_ID } from '../test/gym.ts'

afterEach(closeGyms)

type Manifest = Schemas['AppManifest']
type SitePage = Schemas['AppSitePage']

const PAGE = 'locker-rentals/lockers'
const lockers: SitePage = {
  slug: 'lockers',
  title: 'Lockers',
  object_type: 'locker',
  columns: ['number', 'status'],
  own_entries: { member_field: 'member', columns: ['number', 'rented_until'] },
}

async function visit<T>({ app, env }: Gym, path: string) {
  const response = await app.request(`/public/${path}`, { headers: { [ORGANIZATION_HEADER]: 'chainsaw' } }, env)
  const body = await response.text()
  return { status: response.status, body, data: (JSON.parse(body) as { data: T }).data }
}

const linksOf = async (gym: Gym) => (await visit<Schemas['PublicOrganization']>(gym, 'organization')).data.pages

async function openSite(pages: SitePage[] = [lockers], views?: Manifest['views']) {
  const gym = views ? await createGym({ now: NOW }, { APP_CODE: openCodeLoader() }) : await createGym()
  const app = await openLockers(gym)
  const save = (site_pages: SitePage[], revision: number, change: Partial<Manifest> = {}) =>
    gym.staff<Schemas['AppDetail']>('PUT', `${app.path}/draft`, { revision, manifest: { ...app.manifest, ...change, site_pages } })
  const [renter, other] = addMembers(gym, 2)
  const add = async (values: Schemas['FormValues']) => expect((await gym.staff('POST', app.entries, { values })).status).toBe(201)
  await add({ number: 'A10', status: 'Free', notes: 'Hinge is loose' })
  await add({ number: 'A2', status: 'Rented', member: renter!.id, rented_until: '2027-03-31' })
  await add({ number: 'A3', status: 'Rented', member: other!.id, rented_until: '2027-01-31' })
  const { data, status } = await save(pages, 2, views ? { views: [...(app.manifest.views ?? []), ...views] } : {})
  expect(status).toBe(200)
  const apply = async (revision: number) => expect((await gym.staff('POST', `${app.path}/apply`, { revision })).status).toBe(200)
  return { gym, app, save, apply, draft: data }
}

describe('app pages on the public site', () => {
  it('are private until the business applies a public page', async () => {
    const { gym, draft, apply } = await openSite()
    expect(draft.changes).toMatchObject([{ action: 'added', subject: 'site_page', name: 'Lockers' }])
    expect(await linksOf(gym)).toEqual([])
    expect((await visit(gym, `pages/${PAGE}`)).status).toBe(404)
    await apply(3)
    expect(await linksOf(gym)).toEqual([{ app: 'locker-rentals', page: 'lockers', title: 'Lockers' }])
    expect((await visit(gym, 'pages/locker-rentals/other')).status).toBe(404)
  })

  it('show visitors only the chosen fields', async () => {
    const { gym, apply } = await openSite()
    await apply(3)
    const { data, body } = await visit<Schemas['PublicPage']>(gym, `pages/${PAGE}`)
    expect(data).toEqual({
      title: 'Lockers',
      has_own_entries: true,
      table: {
        columns: [
          { id: 'number', label: 'Number', kind: 'text' },
          { id: 'status', label: 'Status', kind: 'choice' },
        ],
        rows: [
          { number: 'A2', status: 'Rented' },
          { number: 'A3', status: 'Rented' },
          { number: 'A10', status: 'Free' },
        ],
      },
    })
    expect(body).not.toMatch(/Racer|Hinge|2027|0000-4000/)
  })

  it('show members their own entries, also those that the filter leaves out', async () => {
    const { gym, apply } = await openSite([{ ...lockers, filter: { field: 'status', value: 'Free' } }])
    await apply(3)
    expect((await visit<Schemas['PublicPage']>(gym, `pages/${PAGE}`)).data.table.rows).toEqual([{ number: 'A10', status: 'Free' }])
    const own = await gym.member(0)<Schemas['PageTable']>('GET', `/member/pages/${PAGE}`)
    expect(own.data.rows).toEqual([{ number: 'A2', rented_until: '2027-03-31' }])
    expect((await gym.member(1)<Schemas['PageTable']>('GET', `/member/pages/${PAGE}`)).data.rows).toEqual([
      { number: 'A3', rented_until: '2027-01-31' },
    ])
    gym.gym.exec('UPDATE members SET user_id = NULL')
    expect(await gym.member(0)('GET', `/member/pages/${PAGE}`)).toMatchObject({ status: 403, code: 'member_not_linked' })
  })

  it('have no part for members unless the business adds it', async () => {
    const { own_entries: _own, ...open } = lockers
    const { gym, apply } = await openSite([open])
    await apply(3)
    expect((await visit<Schemas['PublicPage']>(gym, `pages/${PAGE}`)).data.has_own_entries).toBe(false)
    expect((await gym.member(0)('GET', `/member/pages/${PAGE}`)).status).toBe(404)
  })

  it('refuse a field that points at a member, and other pages that would not work', async () => {
    const { save } = await openSite()
    const refused = [
      { ...lockers, columns: ['number', 'member'] },
      { ...lockers, own_entries: { member_field: 'member', columns: ['member'] } },
      { ...lockers, own_entries: { member_field: 'number', columns: ['number'] } },
      { ...lockers, columns: ['missing'] },
      { ...lockers, object_type: 'missing' },
      { ...lockers, filter: { field: 'number', value: 'A1' } },
    ]
    for (const page of refused) expect(await save([page], 3)).toMatchObject({ status: 422, code: 'validation_failed' })
    expect((await save([lockers, lockers], 3)).status).toBe(422)
  })

  it('name a program only while it is published', async () => {
    const { gym, app, save, apply } = await openSite()
    const [object] = app.manifest.objects
    const program = { id: 'program', label: 'Program', kind: 'reference' as const, required: false, options: [], reference_target: 'program' as const }
    const objects = [{ ...object!, fields: [...object!.fields, program] }]
    expect((await save([{ ...lockers, columns: ['number', 'program'] }], 3, { objects })).status).toBe(200)
    await apply(4)
    await gym.staff('POST', app.entries, { values: { number: 'A0', status: 'Free', program: PROGRAM_ID } })
    const first = async () => (await visit<Schemas['PublicPage']>(gym, `pages/${PAGE}`)).data.table.rows[0]
    const { name } = gym.gym.query('SELECT name FROM programs WHERE id = ?').get(PROGRAM_ID) as { name: string }
    gym.gym.exec('UPDATE programs SET published = 1')
    expect(await first()).toEqual({ number: 'A0', program: name })
    gym.gym.exec('UPDATE programs SET published = 0')
    expect(await first()).toEqual({ number: 'A0' })
  })

  it('close with the app or the public site', async () => {
    const { gym, app, apply } = await openSite()
    await apply(3)
    expect((await visit(gym, `pages/${PAGE}`)).status).toBe(200)
    gym.directory.exec('UPDATE organizations SET published = 0')
    expect((await visit(gym, `pages/${PAGE}`)).status).toBe(404)
    gym.directory.exec('UPDATE organizations SET published = 1')
    await gym.staff('POST', `${app.path}/archive`, { revision: 4 })
    expect((await visit(gym, `pages/${PAGE}`)).status).toBe(404)
  })
})

describe('a view on a public page', () => {
  const source = `import { Text } from "flowfokus"\nexport default function Doors({ entries, own, signedIn }) { return <Text>{entries.length + own.length + (signedIn ? 1 : 0)}</Text> }`
  const shown = { ...lockers, view: 'doors' }
  const codeOf = (gym: Gym, page = PAGE) => visit<Schemas['AppViewCode']>(gym, `pages/${page}/view`)

  it('gives everyone its code, and still only the public columns', async () => {
    const { gym, apply } = await openSite([shown], [{ id: 'doors', source }])
    expect((await codeOf(gym)).status).toBe(404)
    await apply(3)
    const { data, body } = await visit<Schemas['PublicPage']>(gym, `pages/${PAGE}`)
    expect(data.view?.version).toMatch(/^[0-9a-f]{16}$/)
    expect(body).not.toMatch(/Racer|Hinge|2027|0000-4000/)
    expect((await codeOf(gym)).data.code).toContain('Doors')
    expect((await codeOf(gym, 'locker-rentals/other')).status).toBe(404)
  })

  it('gives no code for a page without a view', async () => {
    const { gym, apply } = await openSite()
    await apply(3)
    expect((await codeOf(gym)).status).toBe(404)
  })

  it('must be a view of the app', async () => {
    const { save } = await openSite()
    expect(await save([shown], 3)).toMatchObject({ status: 422, code: 'validation_failed' })
  })
})

describe('what a member can do on an app page', () => {
  const PATH = `/member/pages/${PAGE}`
  const extend = { id: 'extend', label: 'Extend', when: { field: 'status', value: 'Rented' }, asks: ['rented_until'], sets: [] }
  type Action = NonNullable<Manifest['objects'][number]['actions']>[number]
  const withActions = ({ manifest }: { manifest: Manifest }, ...added: Action[]) => {
    const [object] = manifest.objects
    return { objects: [{ ...object!, actions: [...(object!.actions ?? []), ...added] }] }
  }
  const offering = (...actions: string[]): SitePage => ({ ...lockers, own_entries: { ...lockers.own_entries!, actions } })
  async function openActions() {
    const site = await openSite()
    expect((await site.save([offering('release', 'extend')], 3, withActions(site.app, extend))).status).toBe(200)
    await site.apply(4)
    const own = async (index: number) => (await site.gym.member(index)<Schemas['MemberPage']>('GET', PATH)).data
    const run = (index: number, entry: string, action: string, values: Schemas['FormValues'] = {}) =>
      site.gym.member(index)<Schemas['MemberPage']>('POST', `${PATH}/entries/${entry}/actions/${action}`, { values })
    return { ...site, own, run }
  }

  it('is only what the business offers', async () => {
    const { gym, apply } = await openSite()
    await apply(3)
    const { data } = await gym.member(0)<Schemas['MemberPage']>('GET', PATH)
    expect(data).toMatchObject({ actions: [], entries: [{ available_actions: [] }] })
    expect((await gym.member(0)('POST', `${PATH}/entries/${data.entries[0]!.id}/actions/release`, {})).status).toBe(404)
  })

  it('changes their own entry, and answers with what they have now', async () => {
    const { own, run } = await openActions()
    const before = await own(0)
    const id = before.entries[0]!.id
    expect(before.actions).toMatchObject([{ id: 'release', asks: [] }, { id: 'extend', label: 'Extend', asks: [{ id: 'rented_until', label: 'Rented until', required: true }] }])
    expect(before.entries).toEqual([{ id, available_actions: ['release', 'extend'] }])
    expect((await run(0, id, 'extend', { rented_until: '2027-06-30', status: 'Free' })).status).toBe(422)
    const extended = await run(0, id, 'extend', { rented_until: '2027-06-30' })
    expect(extended).toMatchObject({ status: 200, data: { rows: [{ number: 'A2', rented_until: '2027-06-30' }] } })
    expect((await run(0, id, 'extend')).status).toBe(422)
    expect(await run(0, id, 'release')).toMatchObject({ status: 200, data: { rows: [], entries: [] } })
    expect((await run(0, id, 'release')).status).toBe(404)
  })

  it('never reaches the entry of someone else, or an action the page leaves out', async () => {
    const { own, run, gym, app } = await openActions()
    const [theirs] = (await own(1)).entries
    expect((await run(0, theirs!.id, 'release')).status).toBe(404)
    const free = (await app.page()).blocks.find(({ table }) => table)!.table!.entries.find(({ values }) => values.number === 'A10')!
    expect((await run(0, free.id, 'rent')).status).toBe(404)
    expect((await own(1)).rows).toHaveLength(1)
    gym.gym.exec('UPDATE members SET user_id = NULL')
    expect((await run(1, theirs!.id, 'release')).status).toBe(403)
  })

  it('keeps to the rules, and starts the automations of the app', async () => {
    const { app, save, apply, gym } = await openSite()
    const leave = { id: 'leave', label: 'Leave', asks: [], sets: [{ field: 'member', value: null }] }
    const [object] = withActions(app, extend, leave).objects
    const objects = [{ ...object!, automations: [{ id: 'free', start: { kind: 'changed' as const }, action: 'release' }] }]
    expect((await save([offering('extend', 'leave')], 3, { objects })).status).toBe(200)
    await apply(4)
    const member = gym.member(0)
    const [mine] = (await member<Schemas['MemberPage']>('GET', PATH)).data.entries
    expect(await member('POST', `${PATH}/entries/${mine!.id}/actions/leave`, {})).toMatchObject({ status: 422, code: 'answers_invalid' })
    const extended = await member<Schemas['MemberPage']>('POST', `${PATH}/entries/${mine!.id}/actions/extend`, { values: { rented_until: '2027-06-30' } })
    expect(extended).toMatchObject({ status: 200, data: { entries: [] } })
  })

  it('cannot be an action that sells, runs code, picks a record, or writes text that everyone sees', async () => {
    const { app, save } = await openSite()
    const base = { asks: [], sets: [{ field: 'status', value: 'Free' }] }
    const actions: [Action, string][] = [
      [{ ...base, id: 'a', label: 'A', asks: ['member'] }, 'asks for a record, which a member cannot choose'],
      [{ ...base, id: 'a', label: 'A', asks: ['number'] }, 'asks for text that everyone can see on a public page'],
      [{ id: 'a', label: 'A', asks: [], sets: [], code: { reads: [], sets: ['notes'] } }, 'runs code, which only staff can do'],
    ]
    for (const [action, problem] of actions) {
      const code = action.code ? { code: 'export default { a: () => ({ set: {} }) }' } : {}
      const manifest = { ...app.manifest, ...withActions(app, action), ...code, site_pages: [offering('a')] }
      expect(readManifest(manifest)).toEqual({ ok: false, problems: { 'site_pages.0.own_entries.actions.0': [problem] } })
    }
    expect(await save([offering('missing')], 3)).toMatchObject({ status: 422 })
    expect((await save([offering('a')], 3, withActions(app, { ...base, id: 'a', label: 'A', asks: ['notes'] }))).status).toBe(200)
  })
})

describe('a request from a member', () => {
  const PATH = `/member/pages/${PAGE}`
  const request = { label: 'Request a locker', asks: ['number', 'rented_until'], sets: [{ field: 'status', value: 'Rented' }] }
  const taking = (change: Partial<NonNullable<NonNullable<SitePage['own_entries']>['request']>> = {}): SitePage => ({
    ...lockers,
    columns: ['status'],
    own_entries: { ...lockers.own_entries!, request: { ...request, ...change } },
  })
  async function openRequests(page = taking(), change: Partial<Manifest> = {}) {
    const site = await openSite()
    expect((await site.save([page], 3, change)).status).toBe(200)
    await site.apply(4)
    const send = (index: number, values: Schemas['FormValues']) => site.gym.member(index)<Schemas['MemberPage']>('POST', `${PATH}/entries`, { values })
    return { ...site, send }
  }

  it('is offered only when the business asks for it', async () => {
    const { gym, apply } = await openSite()
    await apply(3)
    expect((await gym.member(0)<Schemas['MemberPage']>('GET', PATH)).data.request).toBeNull()
    expect((await gym.member(0)('POST', `${PATH}/entries`, { values: {} })).status).toBe(404)
  })

  it('adds an entry that points at the member, with the values the business set', async () => {
    const { gym, send, app } = await openRequests()
    expect((await gym.member(0)<Schemas['MemberPage']>('GET', PATH)).data.request).toMatchObject({
      label: 'Request a locker',
      asks: [{ id: 'number', required: true }, { id: 'rented_until', required: false }],
    })
    expect(await send(0, { number: 'B1' })).toMatchObject({ status: 201, data: { rows: [{ number: 'A2' }, { number: 'B1' }] } })
    expect((await gym.member(1)<Schemas['MemberPage']>('GET', PATH)).data.rows).toHaveLength(1)
    const { entries } = (await app.page()).blocks.find(({ table }) => table)!.table!
    const mine = (await gym.member(0)<Schemas['MemberPage']>('GET', PATH)).data.entries[1]!.id
    expect(entries.find(({ id }) => id === mine)!.values).toMatchObject({ number: 'B1', status: 'Rented' })
  })

  it('takes no other field, no missing answer, and no value that breaks a rule', async () => {
    const { send, gym } = await openRequests()
    const [, other] = gym.gym.query('SELECT id FROM members').all() as { id: string }[]
    const refused: Schemas['FormValues'][] = [{ number: 'B1', member: other!.id }, { number: 'B1', status: 'Free' }, {}, { number: 'A10' }]
    for (const values of refused) {
      expect(await send(0, values)).toMatchObject({ status: 422, code: 'answers_invalid' })
    }
    gym.gym.exec('UPDATE members SET user_id = NULL')
    expect((await send(0, { number: 'B1' })).status).toBe(403)
  })

  it('starts the automations of the app, and still counts an entry that they take from the member', async () => {
    const { app } = await openSite()
    const [object] = app.manifest.objects
    const objects = [{ ...object!, automations: [{ id: 'free', start: { kind: 'added' as const }, action: 'release' }] }]
    const { send } = await openRequests(taking(), { objects })
    for (const number of ['B1', 'B2', 'B3', 'B4', 'B5']) {
      expect(await send(0, { number })).toMatchObject({ status: 201, data: { rows: [{ number: 'A2' }] } })
    }
    expect(await send(0, { number: 'B6' })).toMatchObject({ status: 429, code: 'rate_limited' })
  })

  it('stops after five in a day, for that member only', async () => {
    const { send, gym } = await openRequests()
    for (const number of ['B1', 'B2', 'B3', 'B4', 'B5']) expect((await send(0, { number })).status).toBe(201)
    expect(await send(0, { number: 'B6' })).toMatchObject({ status: 429, code: 'rate_limited' })
    expect((await send(1, { number: 'B6' })).status).toBe(201)
    gym.gym.exec("UPDATE metaobject_entries SET created_at = '2020-01-01T00:00:00.000Z'")
    expect((await send(0, { number: 'B7' })).status).toBe(201)
  })

  it('can be the whole page, so visitors see no entries', async () => {
    const { gym } = await openRequests({ ...taking(), columns: [] })
    expect((await visit<Schemas['PublicPage']>(gym, `pages/${PAGE}`)).data).toEqual({
      title: 'Lockers', has_own_entries: true, table: { columns: [], rows: [] },
    })
  })

  it('is refused when it could not work, or lets a member choose a record or write public text', async () => {
    const { app } = await openSite()
    const problemsOf = (page: SitePage) => {
      const read = readManifest({ ...app.manifest, site_pages: [page] })
      return read.ok ? {} : read.problems
    }
    const at = 'site_pages.0.own_entries.request'
    expect(problemsOf(taking())).toEqual({})
    expect(problemsOf(taking({ asks: [] }))).toEqual({ [at]: ['needs a value for Number'] })
    expect(problemsOf(taking({ sets: [] }))).toEqual({ [at]: ['needs a value for Status'] })
    expect(problemsOf(taking({ asks: ['number', 'member'] }))).toEqual({
      [`${at}.asks.1`]: ['uses a field twice'],
      [`${at}.asks`]: ['asks for a record, which a member cannot choose'],
    })
    expect(problemsOf(taking({ asks: ['number', 'status'] }))).toEqual({ [`${at}.sets.0`]: ['uses a field twice'] })
    expect(problemsOf(taking({ sets: [{ field: 'status', value: 'Gone' }] }))).toEqual({ [`${at}.sets.0`]: ['does not fit the field'] })
    expect(problemsOf(taking({ asks: ['number', 'missing'] }))).toEqual({ [`${at}.asks.1`]: ['is not a field of the object'] })
    expect(problemsOf({ ...taking(), columns: ['number'] })).toEqual({ [`${at}.asks`]: ['asks for text that everyone can see on a public page'] })
    const { own_entries: _own, ...open } = lockers
    expect(problemsOf({ ...open, columns: [] })).toEqual({ 'site_pages.0.columns': ['needs at least one column, or a part for members'] })
  })
})
