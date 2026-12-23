import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { openLockers, startLockers } from '../test/apps.ts'
import { closeGyms, createGym, MEMBER_ID } from '../test/gym.ts'
import { CHAINSAW_ID } from '../test/platform.ts'

afterEach(closeGyms)

type Automation = Schemas['AppAutomation']
type Detail = Schemas['AppDetail']
type Entry = Schemas['ObjectEntry']
type Locker = Schemas['AppObject']

const RELEASE: Automation = { id: 'release', start: { kind: 'date', field: 'rented_until', days: 1 }, action: 'release' }
const RENTED = { number: 'A1', status: 'Rented', member: MEMBER_ID, rented_until: '2026-12-16' }

async function openGym(change: (locker: Locker) => Partial<Locker>) {
  const clock = { now: new Date('2026-12-14T04:00:00.000Z') }
  const gym = await createGym(clock)
  gym.directory.exec("UPDATE organizations SET timezone = 'Asia/Kuala_Lumpur'")
  const app = await openLockers(gym)
  const { server } = gym.organization(CHAINSAW_ID)
  let revision = app.detail.app.revision
  const apply = async (next: (locker: Locker) => Partial<Locker>) => {
    const manifest = { ...app.manifest, objects: app.manifest.objects.map((object) => ({ ...object, ...next(object) })) }
    const saved = await gym.staff<Detail>('PUT', `${app.path}/draft`, { revision, manifest })
    expect(saved.status).toBe(200)
    const applied = await gym.staff<Detail>('POST', `${app.path}/apply`, { revision: saved.data.app.revision })
    expect(applied.status).toBe(200)
    revision = applied.data.app.revision
    return saved.data
  }
  await apply(change)
  const add = async (values: Schemas['FormValues']) => {
    const { status, data } = await gym.staff<Entry>('POST', app.entries, { values })
    expect(status).toBe(201)
    return data
  }
  const wake = async (at: string) => {
    clock.now = new Date(at)
    await server.alarm()
  }
  const read = async (id: string) => (await gym.staff<Entry[]>('GET', app.entries)).data.find((entry) => entry.id === id)!.values
  const runs = async () => (await gym.staff<Schemas['AppRun'][]>('GET', `${app.path}/runs`)).data
  return { ...app, gym, clock, apply, add, wake, read, runs, currentRevision: () => revision }
}

describe('automations on a date', () => {
  it('releases a locker at the start of the day after its end date, once', async () => {
    const { add, wake, read, runs, gym } = await openGym(() => ({ automations: [RELEASE] }))
    const { id } = await add(RENTED)
    await wake('2026-12-14T04:00:01.000Z')
    expect(gym.count("scheduled_jobs WHERE run_at = '2026-12-14T16:00:00.000Z'")).toBe(1)
    await wake('2026-12-16T15:59:00.000Z')
    expect((await read(id)).status).toBe('Rented')
    await wake('2026-12-16T16:00:00.000Z')
    expect(await read(id)).toEqual({ number: 'A1', status: 'Free' })
    await wake('2026-12-17T16:00:00.000Z')
    expect(await runs()).toMatchObject([
      { automation: 'Release 1 day after Rented until', object_name: 'Locker', entry_name: 'A1', ran_at: '2026-12-16T16:00:00.000Z', error: null },
    ])
  })

  it('runs once for a date that stays on the entry', async () => {
    const { add, wake, read, gym, entries, runs } = await openGym(({ actions = [] }) => ({
      actions: [...actions, { id: 'close', label: 'Close', asks: [], sets: [{ field: 'status', value: 'Out of order' }] }],
      automations: [{ id: 'close', start: { kind: 'date', field: 'rented_until', days: 0 }, action: 'close' }],
    }))
    const { id } = await add(RENTED)
    await wake('2026-12-15T16:00:00.000Z')
    expect((await read(id)).status).toBe('Out of order')
    await gym.staff('PATCH', `${entries}/${id}`, { values: RENTED })
    await wake('2026-12-16T16:00:00.000Z')
    expect((await read(id)).status).toBe('Rented')
    await gym.staff('PATCH', `${entries}/${id}`, { values: { ...RENTED, rented_until: '2026-12-17' } })
    await wake('2026-12-17T16:00:00.000Z')
    expect((await read(id)).status).toBe('Out of order')
    expect(await runs()).toHaveLength(2)
  })

  it('catches up in steps on every date that has passed when it goes live', async () => {
    const { add, apply, wake, gym, runs } = await openGym(() => ({}))
    for (let n = 0; n < 60; n += 1) await add({ ...RENTED, number: `B${n}`, rented_until: '2026-12-01' })
    await apply(() => ({ automations: [RELEASE] }))
    const freed = () => gym.count(`object_records WHERE json_extract("values", '$.status') = 'Free'`)
    await wake('2026-12-14T05:00:00.000Z')
    expect(freed()).toBe(50)
    await wake('2026-12-14T05:00:01.000Z')
    expect(freed()).toBe(60)
    expect(await runs()).toHaveLength(50)
  })

  it('records what failed, keeps the entry, and tries again after the entry changes', async () => {
    const { add, wake, read, runs, gym, entries } = await openGym(({ rules = [] }) => ({
      rules: [...rules, { kind: 'needed_when', field: 'notes', when: { field: 'status', value: 'Free' } }],
      automations: [RELEASE],
    }))
    const { id } = await add(RENTED)
    await wake('2026-12-16T16:00:00.000Z')
    await wake('2026-12-17T16:00:00.000Z')
    expect(await read(id)).toEqual(RENTED)
    expect(await runs()).toMatchObject([
      { ran_at: '2026-12-16T16:00:00.000Z', error: 'Notes is needed when Status is Free.' },
    ])
    await gym.staff('PATCH', `${entries}/${id}`, { values: { ...RENTED, notes: 'Cleaned' } })
    await wake('2026-12-17T16:00:01.000Z')
    expect((await read(id)).status).toBe('Free')
    expect(await runs()).toMatchObject([{ error: null }])
  })

  it('waits while apps are off, and stops when the app is archived', async () => {
    const { add, wake, gym, path, entries, currentRevision } = await openGym(() => ({ automations: [RELEASE] }))
    const { id } = await add(RENTED)
    const status = () =>
      (gym.gym.query('SELECT json_extract("values", \'$.status\') AS status FROM object_records WHERE id = ?').get(id) as { status: string }).status
    gym.directory.exec("UPDATE features SET state = 'off' WHERE key = 'apps'")
    await wake('2026-12-16T16:00:00.000Z')
    expect(status()).toBe('Rented')
    gym.directory.exec("UPDATE features SET state = 'on' WHERE key = 'apps'")
    await wake('2026-12-17T16:00:00.000Z')
    expect(status()).toBe('Free')
    await gym.staff('PATCH', `${entries}/${id}`, { values: RENTED })
    expect((await gym.staff('POST', `${path}/archive`, { revision: currentRevision() })).status).toBe(200)
    await wake('2026-12-20T16:00:00.000Z')
    expect(status()).toBe('Rented')
    expect(gym.count("scheduled_jobs WHERE kind = 'run_automations'")).toBe(0)
  })

  it('tries later when the directory does not answer', async () => {
    const consoleError = spyOn(console, 'error').mockImplementation(() => undefined)
    const { add, wake, read, gym } = await openGym(() => ({ automations: [RELEASE] }))
    const { id } = await add(RENTED)
    gym.directory.exec('ALTER TABLE organizations RENAME TO hidden')
    await wake('2026-12-16T16:00:00.000Z')
    gym.directory.exec('ALTER TABLE hidden RENAME TO organizations')
    consoleError.mockRestore()
    expect((await read(id)).status).toBe('Rented')
    await wake('2026-12-16T16:01:00.000Z')
    expect((await read(id)).status).toBe('Free')
  })

  const duringRead = ({ env }: { env: { DB: D1Database } }, act: () => void) => {
    const prepare = env.DB.prepare.bind(env.DB)
    return spyOn(env.DB, 'prepare').mockImplementationOnce((query) => {
      act()
      return prepare(query)
    })
  }

  it('leaves a job that a save changed while the directory was read', async () => {
    const { add, wake, read, gym } = await openGym(() => ({ automations: [RELEASE] }))
    const { id } = await add(RENTED)
    await wake('2026-12-15T16:00:00.000Z')
    const due = '2026-12-16T16:00:00.500Z'
    const spy = duringRead(gym, () => gym.gym.exec(`UPDATE scheduled_jobs SET run_at = '${due}', updated_at = '${due}'`))
    await wake('2026-12-16T16:00:00.000Z')
    spy.mockRestore()
    expect((await read(id)).status).toBe('Rented')
    expect(gym.count(`scheduled_jobs WHERE run_at = '${due}'`)).toBe(1)
    await wake(due)
    expect((await read(id)).status).toBe('Free')
  })

  it('does not record a failure on a job that a save changed', async () => {
    const consoleError = spyOn(console, 'error').mockImplementation(() => undefined)
    const { add, wake, gym } = await openGym(() => ({ automations: [RELEASE] }))
    await add(RENTED)
    gym.gym.exec('UPDATE scheduled_jobs SET attempts = 7')
    const spy = duringRead(gym, () => {
      gym.gym.exec("UPDATE scheduled_jobs SET attempts = 0, updated_at = '2026-12-16T16:00:00.500Z'")
      throw new Error('The directory did not answer.')
    })
    await wake('2026-12-16T16:00:00.000Z')
    spy.mockRestore()
    consoleError.mockRestore()
    expect(gym.count('scheduled_jobs WHERE attempts = 0 AND failed_at IS NULL')).toBe(1)
  })

  it('waits while the business is deleted, and stops when it is gone', async () => {
    const { add, wake, gym } = await openGym(() => ({ automations: [RELEASE] }))
    await add(RENTED)
    gym.directory.exec("UPDATE organizations SET workos_deleted_at = '2026-12-15T00:00:00.000Z'")
    await wake('2026-12-16T16:00:00.000Z')
    expect(gym.count('automation_runs')).toBe(0)
    expect(gym.count("scheduled_jobs WHERE run_at = '2026-12-17T16:00:00.000Z'")).toBe(1)
    gym.directory.exec('PRAGMA foreign_keys = OFF; DELETE FROM organizations')
    await wake('2026-12-17T16:00:00.000Z')
    expect(gym.count('automation_runs')).toBe(0)
    expect(gym.count("scheduled_jobs WHERE kind = 'run_automations'")).toBe(0)
  })
})

describe('automations on a save', () => {
  const action = (id: string, when: string, value: string) => ({
    id,
    label: id,
    when: { field: 'status', value: when },
    asks: [],
    sets: [{ field: 'status', value }],
  })

  it('runs in the same save, and does not start another automation', async () => {
    const { add, runs, gym, entries, clock } = await openGym(() => ({
      actions: [action('close', 'Free', 'Out of order'), action('open', 'Out of order', 'Free')],
      automations: [
        { id: 'one', start: { kind: 'added' }, action: 'close' },
        { id: 'two', start: { kind: 'changed' }, action: 'open' },
      ],
    }))
    const { id, values } = await add({ number: 'A1', status: 'Free' })
    expect(values.status).toBe('Out of order')
    expect(await runs()).toMatchObject([{ automation: 'close when an entry is added', error: null }])
    const same = await gym.staff<Entry>('PATCH', `${entries}/${id}`, { values })
    expect(same.data.values.status).toBe('Out of order')
    const renamed = await gym.staff<Entry>('PATCH', `${entries}/${id}`, { values: { ...values, number: 'A2' } })
    expect(renamed.data.values).toEqual({ number: 'A2', status: 'Free' })
    expect(await runs()).toHaveLength(2)
    clock.now = new Date('2027-04-01T04:00:00.000Z')
    await add({ number: 'A3', status: 'Free' })
    expect(await runs()).toMatchObject([{ entry_name: 'A3' }])
  })

  it('keeps the save of a person when the automation breaks a rule', async () => {
    const { add, runs } = await openGym(() => ({
      actions: [action('rent', 'Free', 'Rented')],
      automations: [{ id: 'one', start: { kind: 'added' }, action: 'rent' }],
    }))
    expect((await add({ number: 'A1', status: 'Free' })).values).toEqual({ number: 'A1', status: 'Free' })
    expect(await runs()).toMatchObject([{ error: 'Member is needed when Status is Rented.' }])
  })
})

describe('automations in a manifest', () => {
  it('refuses one that cannot work', async () => {
    const gym = await createGym()
    const { path, manifest } = await startLockers(gym)
    const save = (automations: unknown) =>
      gym.staff('PUT', `${path}/draft`, {
        revision: 1,
        manifest: { ...manifest, objects: manifest.objects.map((object) => ({ ...object, automations })) },
      })
    const start = RELEASE.start
    for (const automations of [
      [{ ...RELEASE, action: 'rent' }],
      [{ ...RELEASE, action: 'gone' }],
      [{ ...RELEASE, start: { ...start, field: 'number' } }],
      [{ ...RELEASE, start: { ...start, days: 366 } }],
      [{ ...RELEASE, start: { ...start, days: 0.5 } }],
      [{ ...RELEASE, start: { kind: 'hourly' } }],
      [RELEASE, RELEASE],
      [RELEASE, { ...RELEASE, id: 'other' }],
    ]) {
      expect((await save(automations)).status).toBe(422)
    }
    expect((await save([RELEASE])).status).toBe(200)
  })

  it('lists its changes, and shows its runs only to staff who manage the app and read entries', async () => {
    const { apply, gym, path } = await openGym(() => ({ automations: [RELEASE] }))
    const { changes } = await apply(() => ({ automations: [{ ...RELEASE, start: { kind: 'changed' } }] }))
    expect(changes).toMatchObject([
      { action: 'changed', subject: 'automation', name: 'Release when an entry is changed', parent: 'Locker' },
    ])
    expect((await gym.staffWith(['settings:manage'])('GET', `${path}/runs`)).status).toBe(403)
    expect((await gym.staffWith(['members:read'])('GET', `${path}/runs`)).status).toBe(403)
    expect((await gym.staffWith(['members:read', 'settings:manage'])('GET', `${path}/runs`)).status).toBe(200)
  })
})
