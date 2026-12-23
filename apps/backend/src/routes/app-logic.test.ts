import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { openLockers, startLockers } from '../test/apps.ts'
import { addMembers, closeGyms, createGym, type Gym, MEMBER_ID, PROGRAM_ID } from '../test/gym.ts'

afterEach(closeGyms)

type Detail = Schemas['AppDetail']
type Entry = Schemas['ObjectEntry']
type Locker = Schemas['AppObject']
type Manifest = Schemas['AppManifest']

const RENTAL = { member: MEMBER_ID, rented_until: '2027-03-01' }

async function openLocker(gym: Gym, values: Schemas['FormValues'] = { number: 'A1', status: 'Free' }) {
  const app = await openLockers(gym)
  const { status, data } = await gym.staff<Entry>('POST', app.entries, { values })
  expect(status).toBe(201)
  const act = (action: string, input?: object) => gym.staff<Entry>('POST', `${app.entries}/${data.id}/actions/${action}`, { values: input })
  return { ...app, entry: data, act }
}

const changeLocker = (manifest: Manifest, change: Partial<Locker>): Manifest => ({
  ...manifest,
  objects: manifest.objects.map((object) => ({ ...object, ...change })),
})

describe('app actions', () => {
  it('rents a locker and releases it', async () => {
    const gym = await createGym()
    const { entry, act, page } = await openLocker(gym, { number: 'A1', status: 'Free', notes: 'Near the door' })
    expect(entry.available_actions).toEqual(['rent'])
    const rented = await act('rent', RENTAL)
    expect(rented).toMatchObject({ status: 200, data: { available_actions: ['release'], references: { member: { id: MEMBER_ID } } } })
    expect(rented.data.values).toEqual({ number: 'A1', status: 'Rented', notes: 'Near the door', ...RENTAL })
    const table = (await page()).blocks[2]!.table!
    expect(table.actions.map(({ id }) => id)).toEqual(['rent', 'release'])
    expect(table.entries[0]!.available_actions).toEqual(['release'])

    const released = await act('release')
    expect(released.data.values).toEqual({ number: 'A1', status: 'Free', notes: 'Near the door' })
  })

  it('gives one locker to one of two staff who rent it at once', async () => {
    const gym = await createGym()
    const { act, entries } = await openLocker(gym)
    const [other] = addMembers(gym, 1)
    const results = await Promise.all([act('rent', RENTAL), act('rent', { ...RENTAL, member: other!.id })])
    expect(results.map(({ status }) => status).sort((a, b) => a - b)).toEqual([200, 409])
    expect(results.find(({ status }) => status === 409)!.code).toBe('action_unavailable')
    const winner = results.find(({ status }) => status === 200)!.data.values.member
    expect((await gym.staff<Entry[]>('GET', entries)).data[0]!.values.member).toBe(winner!)
  })

  it('changes nothing when an answer is missing, wrong, or not asked for', async () => {
    const gym = await createGym()
    const { act, entries } = await openLocker(gym)
    for (const input of [undefined, { member: MEMBER_ID }, { ...RENTAL, member: PROGRAM_ID }, { ...RENTAL, notes: 'x' }]) {
      expect(await act('rent', input)).toMatchObject({ status: 422, code: 'answers_invalid' })
    }
    expect((await act('sell')).status).toBe(404)
    expect((await gym.staff<Entry[]>('GET', entries)).data[0]!.values).toEqual({ number: 'A1', status: 'Free' })
  })

  it('never unticks a checkbox that must stay ticked', async () => {
    const gym = await createGym()
    const { path, manifest, detail, entries } = await openLocker(gym)
    const agreed: Schemas['AppField'] = { id: 'agreed', label: 'Agreed', kind: 'checkbox', required: true, options: [] }
    const { fields } = manifest.objects[0]!
    const withAction = (action: Partial<Schemas['AppAction']>) =>
      changeLocker(manifest, { fields: [...fields, agreed], actions: [{ id: 'check', label: 'Check', asks: [], sets: [], ...action }] })
    const save = (action: Partial<Schemas['AppAction']>) =>
      gym.staff<Detail>('PUT', `${path}/draft`, { revision: detail.app.revision, manifest: withAction(action) })
    expect((await save({ sets: [{ field: 'agreed', value: false }] })).status).toBe(422)
    expect((await save({ asks: ['agreed'] })).status).toBe(200)
    expect((await gym.staff('POST', `${path}/apply`, { revision: detail.app.revision + 1 })).status).toBe(200)
    const values = { number: 'A2', status: 'Free', agreed: true }
    const { data } = await gym.staff<Entry>('POST', entries, { values })
    const check = (answer: boolean) => gym.staff<Entry>('POST', `${entries}/${data.id}/actions/check`, { values: { agreed: answer } })
    expect(await check(false)).toMatchObject({ status: 422, code: 'answers_invalid' })
    expect((await check(true)).data.values).toEqual(values)
  })

  it('needs the permission and the feature of an entry write', async () => {
    const gym = await createGym()
    const { entry, entries, act } = await openLocker(gym)
    const path = `${entries}/${entry.id}/actions/rent`
    expect((await gym.staffWith(['members:read'])('POST', path, { values: RENTAL })).status).toBe(403)
    gym.directory.exec("UPDATE features SET state = 'off' WHERE key = 'apps'")
    expect((await act('rent', RENTAL)).status).toBe(404)
  })

  it('fills in the date of today in the time zone of the business', async () => {
    const clock = { now: new Date('2026-12-14T18:00:00.000Z') }
    const gym = await createGym(clock)
    gym.directory.exec("UPDATE organizations SET timezone = 'Asia/Kuala_Lumpur'")
    const started = await gym.staff<Detail>('POST', '/staff/apps', { blueprint: 'equipment-care' })
    await gym.staff('POST', `/staff/apps/${started.data.app.id}/apply`, { revision: 1 })
    const page = await gym.staff<Schemas['AppPageView']>('GET', '/staff/app-pages/equipment-care/equipment')
    const entries = `/staff/objects/${page.data.blocks[1]!.table!.object_id}/entries`
    const { data } = await gym.staff<Entry>('POST', entries, { values: { name: 'Bike', condition: 'Needs repair' } })
    const checked = await gym.staff<Entry>('POST', `${entries}/${data.id}/actions/checked`, { values: { condition: 'Good' } })
    expect(checked.data.values).toEqual({ name: 'Bike', condition: 'Good', last_checked: '2026-12-15' })
  })

  it('shows the actions of a draft in its preview only', async () => {
    const gym = await createGym()
    const { path, manifest, page } = await openLocker(gym)
    const [rent] = manifest.objects[0]!.actions!
    const next = changeLocker(manifest, { actions: [{ ...rent!, label: 'Hire' }] })
    const saved = await gym.staff<Detail>('PUT', `${path}/draft`, { revision: 2, manifest: next })
    expect(saved.data.changes).toMatchObject([
      { action: 'changed', subject: 'action', name: 'Hire', parent: 'Locker' },
      { action: 'removed', subject: 'action', name: 'Release', parent: 'Locker' },
    ])
    const labels = async (query?: string) => (await page(query)).blocks[2]!.table!.actions.map(({ label }) => label)
    expect(await labels('?draft=true')).toEqual(['Hire'])
    expect(await labels()).toEqual(['Rent', 'Release'])
  })
})

describe('app rules', () => {
  it('keeps a value unique among the entries that are not archived', async () => {
    const gym = await createGym()
    const { entry, entries } = await openLocker(gym)
    const add = (number: string) => gym.staff<Entry>('POST', entries, { values: { number, status: 'Free' } })
    expect(await add(' a1 ')).toMatchObject({ status: 422, code: 'answers_invalid' })
    const { data: second } = await add('A2')
    const rename = (id: string, number: string) => gym.staff('PATCH', `${entries}/${id}`, { values: { number, status: 'Free' } })
    expect((await rename(second.id, 'A1')).status).toBe(422)
    expect((await rename(entry.id, 'A1')).status).toBe(200)
    await gym.staff('POST', `${entries}/${entry.id}/archive`)
    expect((await add('A1')).status).toBe(201)
  })

  it('asks for a member on a rented locker, however it is saved', async () => {
    const gym = await createGym()
    const { path, manifest, entry, entries, act } = await openLocker(gym)
    const rented = { number: 'A1', status: 'Rented' }
    expect((await gym.staff('POST', entries, { values: { ...rented, number: 'A2' } })).status).toBe(422)
    expect((await gym.staff('PATCH', `${entries}/${entry.id}`, { values: rented })).status).toBe(422)
    const [rent] = manifest.objects[0]!.actions!
    const next = changeLocker(manifest, { actions: [{ ...rent!, asks: [] }] })
    await gym.staff('PUT', `${path}/draft`, { revision: 2, manifest: next })
    expect((await gym.staff('POST', `${path}/apply`, { revision: 3 })).status).toBe(200)
    expect(await act('rent')).toMatchObject({ status: 422, code: 'answers_invalid' })
  })

  const status = { field: 'status', value: 'Free' }
  const action = { id: 'act', label: 'Act', asks: [], sets: [status] }
  const breaks: [string, Partial<Locker>][] = [
    ['a rule about an unknown field', { rules: [{ kind: 'unique', field: 'colour' }] }],
    ['a unique long text', { rules: [{ kind: 'unique', field: 'notes' }] }],
    ['a rule with a value that is no option', { rules: [{ kind: 'needed_when', field: 'member', when: { field: 'status', value: 'Lost' } }] }],
    ['a rule twice', { rules: [{ kind: 'unique', field: 'number' }, { kind: 'unique', field: 'number' }] }],
    ['an action twice', { actions: [action, action] }],
    ['an action that changes nothing', { actions: [{ ...action, sets: [] }] }],
    ['an action that asks for an unknown field', { actions: [{ ...action, asks: ['colour'] }] }],
    ['an action that asks for what it sets', { actions: [{ ...action, asks: ['status'] }] }],
    ['an action that empties a required field', { actions: [{ ...action, sets: [{ field: 'status', value: null }] }] }],
    ['an action that sets no option', { actions: [{ ...action, sets: [{ field: 'status', value: 'Lost' }] }] }],
    ['an action that writes text', { actions: [{ ...action, sets: [{ field: 'notes', value: 'x' }] }] }],
    ['an action that sets a fixed date', { actions: [{ ...action, sets: [{ field: 'rented_until', value: '2027-01-01' }] }] }],
  ]
  it.each(breaks)('refuses an app with %s', async (_, change) => {
    const gym = await createGym()
    const { path, manifest } = await startLockers(gym)
    const refused = await gym.staff('PUT', `${path}/draft`, { revision: 1, manifest: changeLocker(manifest, change) })
    expect(refused).toMatchObject({ status: 422, code: 'validation_failed' })
  })
})
