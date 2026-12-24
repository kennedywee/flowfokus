import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { openLockers } from '../test/apps.ts'
import { closeGyms, createGym } from '../test/gym.ts'

afterEach(closeGyms)

type Entry = Schemas['ObjectEntry']

async function open() {
  const gym = await createGym()
  const { entries: path } = await openLockers(gym)
  const object_id = path.split('/')[3]!
  const add = async (number: string) => (await gym.staff<Entry>('POST', path, { values: { number, status: 'Free' } })).data
  const [first, second] = [await add('1'), await add('2')]
  const read = async () => Object.fromEntries((await gym.staff<Entry[]>('GET', path)).data.map(({ id, values }) => [id, values]))
  const send = (changes: object[], staff = gym.staff) => staff<Entry[]>('POST', '/staff/entry-changes', { changes: changes.map((change) => ({ object_id, ...change })) })
  return { gym, first, second, read, send }
}

describe('several changes to entries at once', () => {
  it('saves them in order, each on top of the ones before it', async () => {
    const { gym, first, second, read, send } = await open()
    const { status, data } = await send([
      { kind: 'change', entry_id: first.id, values: { number: '1 old' }, updated_at: first.updated_at },
      { kind: 'change', entry_id: second.id, values: { number: '1', notes: 'Moved' } },
      { kind: 'change', entry_id: first.id, values: { number: '2' } },
      { kind: 'change', entry_id: second.id, clear: ['notes'] },
      { kind: 'add', values: { number: '3', status: 'Free' } },
    ])
    expect(status).toBe(200)
    expect(data).toHaveLength(5)
    expect(await read()).toMatchObject({ [first.id]: { number: '2', status: 'Free' }, [second.id]: { number: '1', status: 'Free' } })
    expect((await read())[second.id]?.notes).toBeUndefined()
    expect(gym.count('metaobject_entries')).toBe(3)
  })

  it('runs an action that an earlier change makes possible', async () => {
    const { gym, first, read, send } = await open()
    const { data: members } = await gym.staff<{ id: string }[]>('GET', '/staff/members')
    const rent = { kind: 'run', entry_id: first.id, action_id: 'rent', values: { member: members[0]!.id, rented_until: '2027-01-31' } }
    const { status } = await send([rent, { kind: 'run', entry_id: first.id, action_id: 'release' }, rent])
    expect(status).toBe(200)
    expect((await read())[first.id]).toMatchObject({ status: 'Rented', member: members[0]!.id })
  })

  it('saves nothing when one is refused', async () => {
    const { gym, first, second, read, send } = await open()
    const before = await read()
    const events = gym.count('events')
    const good = { kind: 'change', entry_id: first.id, values: { notes: 'Gone' } }
    for (const [wrong, status] of [
      [{ kind: 'change', entry_id: second.id, values: { number: '1' } }, 422],
      [{ kind: 'run', entry_id: second.id, action_id: 'release' }, 409],
      [{ kind: 'change', entry_id: second.id, values: {}, updated_at: '2020-01-01T00:00:00.000Z' }, 409],
      [{ kind: 'change', entry_id: '00000000-0000-4000-9000-000000000999', values: {} }, 404],
    ] as const) {
      const refused = await send([good, wrong])
      expect(refused.status).toBe(status)
      expect(await read()).toEqual(before)
    }
    expect(gym.count('events')).toBe(events)
  })

  it('needs the permission, and at least one change it knows', async () => {
    const { gym, first, send } = await open()
    expect((await send([{ kind: 'change', entry_id: first.id, values: {} }], gym.staffWith(['members:read']))).status).toBe(403)
    expect((await send([])).status).toBe(422)
    expect((await send([{ kind: 'archive', entry_id: first.id }])).status).toBe(422)
  })
})
