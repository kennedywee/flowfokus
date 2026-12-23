import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { ORGANIZATION_HEADER } from '../gateway/claims.ts'
import { openLockers } from '../test/apps.ts'
import { addMembers, closeGyms, createGym, type Gym, PROGRAM_ID } from '../test/gym.ts'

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

async function openSite(pages: SitePage[] = [lockers]) {
  const gym = await createGym()
  const app = await openLockers(gym)
  const save = (site_pages: SitePage[], revision: number, change: Partial<Manifest> = {}) =>
    gym.staff<Schemas['AppDetail']>('PUT', `${app.path}/draft`, { revision, manifest: { ...app.manifest, ...change, site_pages } })
  const [renter, other] = addMembers(gym, 2)
  const add = async (values: Schemas['FormValues']) => expect((await gym.staff('POST', app.entries, { values })).status).toBe(201)
  await add({ number: 'A10', status: 'Free', notes: 'Hinge is loose' })
  await add({ number: 'A2', status: 'Rented', member: renter!.id, rented_until: '2027-03-31' })
  await add({ number: 'A3', status: 'Rented', member: other!.id, rented_until: '2027-01-31' })
  const { data, status } = await save(pages, 2)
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

  it('close with the app, the apps feature, or the public site', async () => {
    const { gym, app, apply } = await openSite()
    await apply(3)
    gym.directory.exec("UPDATE features SET state = 'off' WHERE key = 'apps'")
    expect(await linksOf(gym)).toEqual([])
    expect((await visit(gym, `pages/${PAGE}`)).status).toBe(404)
    expect((await gym.member(0)('GET', `/member/pages/${PAGE}`)).status).toBe(404)
    gym.directory.exec("UPDATE features SET state = 'on' WHERE key = 'apps'")
    expect((await visit(gym, `pages/${PAGE}`)).status).toBe(200)
    gym.directory.exec('UPDATE organizations SET published = 0')
    expect((await visit(gym, `pages/${PAGE}`)).status).toBe(404)
    gym.directory.exec('UPDATE organizations SET published = 1')
    await gym.staff('POST', `${app.path}/archive`, { revision: 4 })
    expect((await visit(gym, `pages/${PAGE}`)).status).toBe(404)
  })
})
