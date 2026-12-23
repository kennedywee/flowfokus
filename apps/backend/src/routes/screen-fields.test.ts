import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { closeGyms, createGym, type Gym, MEMBER_ID, PROGRAM_ID, testId } from '../test/gym.ts'

afterEach(closeGyms)

type Screen = Schemas['ScreenFields']
type Fields = Schemas['RecordFields']

const PATH = '/staff/screen-fields'
const BELT = { label: 'Belt', kind: 'choice', options: ['White', 'Blue'] }
const COACH = { label: 'Coach', kind: 'reference', reference_target: 'member' }
const member = `${PATH}/member/${MEMBER_ID}`

async function addFields({ staff }: Gym, screen = 'member', fields: object[] = [BELT, COACH]) {
  const { data: screens } = await staff<Screen[]>('GET', PATH)
  const { updated_at } = screens.find((known) => known.screen === screen)!
  const { status, data } = await staff<Screen>('PUT', `${PATH}/${screen}`, { fields, updated_at })
  expect(status).toBe(200)
  return data.fields
}

describe('fields that a business adds to a built-in screen', () => {
  it('starts without fields on the three screens', async () => {
    const gym = await createGym()
    const { data } = await gym.staff<Screen[]>('GET', PATH)
    expect(data).toEqual((['member', 'program', 'sale'] as const).map((screen) => ({ screen, fields: [], sections: [], updated_at: null })))
    expect((await gym.staff<Fields>('GET', member)).data).toEqual({ fields: [], values: {}, references: {}, updated_at: null })
    expect(await gym.staff('PUT', member, { values: {}, updated_at: null })).toMatchObject({ status: 404 })
  })

  it('keeps one set of values for each record', async () => {
    const gym = await createGym()
    const [belt, coach] = await addFields(gym)
    const values = { [belt!.id]: 'Blue', [coach!.id]: MEMBER_ID }
    const saved = await gym.staff<Fields>('PUT', member, { values, updated_at: null })
    expect(saved).toMatchObject({ status: 200, data: { values, references: { [coach!.id]: { target: 'member', id: MEMBER_ID } } } })
    expect((await gym.staff<Fields>('GET', member)).data).toEqual(saved.data)
    expect(await gym.staff('PUT', member, { values: {}, updated_at: null })).toMatchObject({ status: 409, code: 'version_conflict' })
    const cleared = await gym.staff<Fields>('PUT', member, { values: {}, updated_at: saved.data.updated_at })
    expect(cleared).toMatchObject({ status: 200, data: { values: {} } })
    expect(gym.count('object_records')).toBe(1)
  })

  it('adds fields to programs and sales too', async () => {
    const gym = await createGym()
    const [field] = await addFields(gym, 'program', [{ label: 'Level', kind: 'text' }])
    const saved = await gym.staff<Fields>('PUT', `${PATH}/program/${PROGRAM_ID}`, { values: { [field!.id]: 'Beginner' }, updated_at: null })
    expect(saved).toMatchObject({ status: 200, data: { values: { [field!.id]: 'Beginner' } } })
    await addFields(gym, 'sale', [{ label: 'Invoice', kind: 'text' }])
    expect((await gym.staff('GET', `${PATH}/sale/${testId(999)}`)).status).toBe(404)
    expect((await gym.staff<Fields>('GET', member)).data.fields).toEqual([])
  })

  it('refuses fields that are based on an older list', async () => {
    const gym = await createGym()
    const [belt] = await addFields(gym, 'member', [BELT])
    const late = await gym.staff('PUT', `${PATH}/member`, { fields: [COACH], updated_at: null })
    expect(late).toMatchObject({ status: 409, code: 'version_conflict' })
    expect((await gym.staff('PUT', `${PATH}/member`, { fields: [COACH] })).status).toBe(422)
    expect((await gym.staff<Fields>('GET', member)).data.fields).toEqual([belt!])
  })

  it('refuses a record of another business', async () => {
    const gym = await createGym()
    const [belt] = await addFields(gym)
    gym.gym.exec('PRAGMA foreign_keys = OFF')
    gym.gym.query('UPDATE members SET organization_id = ? WHERE id = ?').run(testId(998), MEMBER_ID)
    expect((await gym.staff('GET', member)).status).toBe(404)
    expect((await gym.staff('PUT', member, { values: { [belt!.id]: 'Blue' }, updated_at: null })).status).toBe(404)
  })

  it('refuses values and fields that do not fit', async () => {
    const gym = await createGym()
    const [belt, coach] = await addFields(gym)
    const wrong = [{ [belt!.id]: 'Pink' }, { [coach!.id]: testId(999) }, { other: 'x' }]
    for (const values of wrong) expect((await gym.staff('PUT', member, { values, updated_at: null })).status).toBe(422)
    expect((await gym.staff('PUT', member, { values: {} })).status).toBe(422)
    const { updated_at } = (await gym.staff<Screen[]>('GET', PATH)).data[0]!
    expect((await gym.staff('PUT', `${PATH}/member`, { updated_at, fields: [{ ...BELT, id: belt!.id, kind: 'text' }] })).status).toBe(422)
    expect((await gym.staff('PUT', `${PATH}/member`, { updated_at })).status).toBe(422)
    expect((await gym.staff('PUT', `${PATH}/booking`, { fields: [BELT] })).status).toBe(404)
    expect(gym.count('object_records')).toBe(0)
  })

  it('keeps the values of a field that was removed', async () => {
    const gym = await createGym()
    const [belt, coach] = await addFields(gym)
    const saved = await gym.staff<Fields>('PUT', member, { values: { [belt!.id]: 'Blue' }, updated_at: null })
    expect((await gym.staff('PUT', member, { updated_at: saved.data.updated_at })).status).toBe(422)
    expect((await gym.staff<Fields>('GET', member)).data).toEqual(saved.data)
    await addFields(gym, 'member', [coach!])
    const now = await gym.staff<Fields>('PUT', member, { values: {}, updated_at: saved.data.updated_at })
    expect(now).toMatchObject({ status: 200, data: { values: {} } })
    expect(gym.gym.query('SELECT "values" AS v FROM object_records').get()).toEqual({ v: JSON.stringify({ [belt!.id]: 'Blue' }) })
    expect(await addFields(gym, 'member', [])).toEqual([])
  })

  it('needs the permissions of the record, and the feature', async () => {
    const gym = await createGym()
    const [, coach] = await addFields(gym)
    const clerk = gym.staffWith(['members:read'])
    expect((await clerk('GET', PATH)).status).toBe(403)
    expect((await clerk('PUT', `${PATH}/member`, { fields: [] })).status).toBe(403)
    expect((await clerk('GET', member)).status).toBe(200)
    expect((await clerk('PUT', member, { values: {}, updated_at: null })).status).toBe(403)
    expect((await clerk('GET', `${PATH}/program/${PROGRAM_ID}`)).status).toBe(403)
    await addFields(gym, 'program', [{ ...COACH, id: undefined }])
    const { data } = await gym.staff<Screen[]>('GET', PATH)
    const lead = data.find(({ screen }) => screen === 'program')!.fields[0]!
    const path = `${PATH}/program/${PROGRAM_ID}`
    await gym.staff('PUT', path, { values: { [lead.id]: MEMBER_ID }, updated_at: null })
    expect((await gym.staffWith(['programs:read'])<Fields>('GET', path)).data.references).toEqual({})
    expect(coach!.reference_target).toBe('member')
    gym.directory.exec("UPDATE features SET state = 'off' WHERE key = 'objects'")
    expect((await gym.staff('GET', member)).status).toBe(404)
  })

  it('stays out of the metaobjects and the forms', async () => {
    const gym = await createGym()
    await addFields(gym)
    expect((await gym.staff<unknown[]>('GET', '/staff/objects')).data).toEqual([])
    const { data } = await gym.staff<Schemas['ObjectDefinition']>('POST', '/staff/objects', { name: 'Member', fields: [{ label: 'Name', kind: 'text' }] })
    expect(data.type).toBe('member')
  })
})
