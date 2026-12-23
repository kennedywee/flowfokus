import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { applyMigrations } from '../organization/db/migrator.ts'
import { closeGyms, createGym, type Gym, NOW, NOW_ISO, testId } from '../test/gym.ts'
import { CHAINSAW_ID, loadOrganizationMigrations } from '../test/platform.ts'
import { createTestStorage } from '../test/storage.ts'

afterEach(closeGyms)

type Definition = Schemas['ObjectDefinition']
type Entry = Schemas['ObjectEntry']

const COACH = {
  name: 'Coach profile',
  fields: [
    { label: 'Name', kind: 'text', required: true },
    { label: 'Specialty', kind: 'choice', options: ['Boxing', 'Muay Thai'] },
  ],
}

async function define({ staff }: Gym, input: object = COACH) {
  const created = await staff<Definition>('POST', '/staff/objects', input)
  expect(created).toMatchObject({ status: 201 })
  const { data } = created
  const values = (name: string, specialty = 'Boxing') => ({ [data.fields[0]!.id]: name, [data.fields[1]!.id]: specialty })
  return { object: data, path: `/staff/objects/${data.id}/entries`, values }
}

describe('metaobjects', () => {
  it('names the type once and keeps it', async () => {
    const gym = await createGym()
    const { object } = await define(gym)
    expect(object).toMatchObject({ type: 'coach-profile', entry_count: 0 })
    expect((await define(gym)).object.type).toBe('coach-profile-2')
    const taken = await gym.staff('POST', '/staff/objects', { ...COACH, type: 'coach-profile' })
    expect(taken).toMatchObject({ status: 422, code: 'validation_failed' })

    const path = `/staff/objects/${object.id}`
    expect((await gym.staff('PATCH', path, { type: 'trainer' })).status).toBe(422)
    const renamed = await gym.staff<Definition>('PATCH', path, { name: 'Trainer' })
    expect(renamed.data).toMatchObject({ name: 'Trainer', type: 'coach-profile', fields: object.fields })
  })

  it.each([
    [{ ...COACH, name: ' ' }],
    [{ ...COACH, type: 'Coach Profile' }],
    [{ ...COACH, fields: [] }],
    [{ ...COACH, fields: [{ label: 'Age', kind: 'number' }] }],
  ])('refuses the object %j', async (input) => {
    const gym = await createGym()
    expect(await gym.staff('POST', '/staff/objects', input)).toMatchObject({ status: 422, code: 'validation_failed' })
    expect(gym.count('object_definitions')).toBe(0)
  })

  it('adds, changes, and archives entries', async () => {
    const gym = await createGym()
    const { object, path, values } = await define(gym)
    const aina = await gym.staff<Entry>('POST', path, { values: values('Aina Razak') })
    expect(aina).toMatchObject({ status: 201, data: { handle: 'aina-razak', display_name: 'Aina Razak' } })
    const second = await gym.staff<Entry>('POST', path, { values: values('Aina Razak') })
    expect(second.data.handle).toBe('aina-razak-2')
    expect((await gym.staff('POST', path, { handle: 'aina-razak', values: values('Else') })).status).toBe(422)

    const changed = await gym.staff<Entry>('PATCH', `${path}/${second.data.id}`, { values: values('Zul', 'Muay Thai') })
    expect(changed.data).toMatchObject({ handle: 'aina-razak-2', display_name: 'Zul' })
    const names = async () => (await gym.staff<Entry[]>('GET', path)).data.map(({ display_name }) => display_name)
    expect(await names()).toEqual(['Aina Razak', 'Zul'])

    expect((await gym.staff('POST', `${path}/${aina.data.id}/archive`)).status).toBe(200)
    expect(await names()).toEqual(['Zul'])
    expect((await gym.staff<Definition[]>('GET', '/staff/objects')).data).toMatchObject([{ id: object.id, entry_count: 1 }])
    expect((await gym.staff('PATCH', `${path}/${aina.data.id}`, { values: values('Back') })).status).toBe(404)
  })

  it('refuses a change to an older copy of an entry', async () => {
    const clock = { now: NOW }
    const gym = await createGym(clock)
    const { path, values } = await define(gym)
    const { data: old } = await gym.staff<Entry>('POST', path, { values: values('Aina') })
    const save = (name: string, updated_at?: unknown) => gym.staff<Entry>('PATCH', `${path}/${old.id}`, { values: values(name), updated_at })
    clock.now = new Date(NOW.getTime() + 60_000)
    const first = await save('Aina Razak', old.updated_at)
    expect(first.status).toBe(200)
    expect(await save('Aina R.', old.updated_at)).toMatchObject({ status: 409, code: 'version_conflict' })
    expect((await gym.staff<Entry[]>('GET', path)).data[0]!.display_name).toBe('Aina Razak')
    expect((await save('Aina R.', first.data.updated_at)).status).toBe(200)
    expect((await save('Aina')).status).toBe(200)
  })

  it('checks values, and keeps entries readable after the fields change', async () => {
    const gym = await createGym()
    const { object, path, values } = await define(gym)
    expect((await gym.staff('POST', path, { values: values('') })).code).toBe('answers_invalid')
    expect((await gym.staff('POST', path, { values: values('Aina', 'Yoga') })).code).toBe('answers_invalid')
    expect(gym.count('object_records')).toBe(0)

    await gym.staff('POST', path, { values: values('Aina') })
    await gym.staff('PATCH', `/staff/objects/${object.id}`, {
      fields: [object.fields[0], { label: 'Bio', kind: 'long_text', required: true }],
    })
    const [entry] = (await gym.staff<Entry[]>('GET', path)).data
    expect(entry!.values).toEqual({ [object.fields[0]!.id]: 'Aina' })
  })

  it.each([[null], ['text'], [[]]])('keeps the values when it is sent %j', async (sent) => {
    const gym = await createGym()
    const { path, values } = await define(gym, { ...COACH, fields: COACH.fields.map((field) => ({ ...field, required: false })) })
    const { data } = await gym.staff<Entry>('POST', path, { values: values('Aina') })
    expect((await gym.staff('PATCH', `${path}/${data.id}`, { values: sent })).status).toBe(422)
    expect((await gym.staff<Entry[]>('GET', path)).data[0]!.values).toEqual(data.values)
  })

  it('makes a plain handle from an accented name', async () => {
    const gym = await createGym()
    const { path, values } = await define(gym)
    expect((await gym.staff<Entry>('POST', path, { values: values('Joséphine São') })).data.handle).toBe('josephine-sao')
  })

  it('keeps forms and objects apart', async () => {
    const gym = await createGym()
    const { object } = await define(gym)
    const form = await gym.staff<Schemas['Form']>('POST', '/staff/forms', { ...COACH, asked: 'once' })
    expect((await gym.staff<Schemas['Form'][]>('GET', '/staff/forms')).data.map(({ id }) => id)).toEqual([form.data.id])
    expect((await gym.staff<Definition[]>('GET', '/staff/objects')).data.map(({ id }) => id)).toEqual([object.id])
    expect((await gym.staff('POST', `/staff/objects/${form.data.id}/archive`)).status).toBe(404)
    expect((await gym.staff('POST', `/staff/forms/${object.id}/archive`)).status).toBe(404)
  })

  it('hides objects while the feature is off', async () => {
    const gym = await createGym()
    const { path } = await define(gym)
    gym.directory.exec("UPDATE features SET state = 'off' WHERE key = 'objects'")
    expect((await gym.staff('GET', '/staff/objects')).status).toBe(404)
    expect((await gym.staff('GET', path)).status).toBe(404)
  })

  it('gives forms made before this change their own type', () => {
    const { sqlite, storage } = createTestStorage()
    const all = loadOrganizationMigrations()
    const before = { ...all, journal: { ...all.journal, entries: all.journal.entries.slice(0, 3) } }
    applyMigrations(storage, before, { nowIso: NOW_ISO, restorePoint: null })
    for (const n of [1, 2]) {
      sqlite
        .query(
          "INSERT INTO object_definitions (id, organization_id, name, fields, created_at, updated_at) VALUES (?, ?, 'Waiver', '[]', ?, ?)",
        )
        .run(testId(n), CHAINSAW_ID, NOW_ISO, NOW_ISO)
    }
    applyMigrations(storage, all, { nowIso: NOW_ISO, restorePoint: null })
    expect(sqlite.query('SELECT type, purpose FROM object_definitions ORDER BY id').all()).toEqual(
      [1, 2].map((n) => ({ type: `form-${testId(n)}`, purpose: 'form' })),
    )
  })
})
