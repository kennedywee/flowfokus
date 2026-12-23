import { afterEach, describe, expect, it } from 'bun:test'
import type { Permission, Schemas } from '@flowfokus/api'
import type { ToolCaller } from '../organization/domain/apps/define-tool.ts'
import { runAppTool } from '../organization/domain/apps/tools.ts'
import { applyMigrations } from '../organization/db/migrator.ts'
import { createOrganizationRuntime } from '../organization/runtime.ts'
import { openLockers } from '../test/apps.ts'
import { openCodeLoader } from '../test/code.ts'
import { closeGyms, createGym, KENNEDY_ID, MEMBER_ID, MEMBERSHIP_PRICE_ID, NOW, NOW_ISO, TICKET_PRICE_ID } from '../test/gym.ts'
import { CHAINSAW_ID, loadOrganizationMigrations } from '../test/platform.ts'
import { createTestStorage } from '../test/storage.ts'

afterEach(closeGyms)

type Detail = Schemas['AppDetail']
type Entry = Schemas['ObjectEntry']
type Manifest = Schemas['AppManifest']

const RENTAL = { member: MEMBER_ID, rented_until: '2027-03-01' }
const PRICE: Schemas['AppField'] = { id: 'price', label: 'Price', kind: 'reference', required: false, options: [], reference_target: 'price' }
const TRAINER: Schemas['AppField'] = { ...PRICE, id: 'trainer', label: 'Trainer', reference_target: 'member' }
const PICK_PRICE = `export default {
  rent({ entry, answers, today, prices }) {
    if (answers.rented_until <= today) return { refuse: 'Choose a day after today.' }
    const cheapest = [...prices].sort((a, b) => a.amount_minor - b.amount_minor)[0]
    return { set: { price: cheapest.id } }
  },
}`

function withCode(manifest: Manifest, code: string, reads: Schemas['AppActionCode']['reads'] = ['prices']): Manifest {
  const objects = manifest.objects.map((object) => ({
    ...object,
    fields: [...object.fields, PRICE, TRAINER],
    actions: object.actions!.map((action) => (action.id === 'rent' ? { ...action, code: { reads, sets: ['price', 'notes', 'trainer'] } } : action)),
  }))
  return { ...manifest, objects, code }
}

async function openCode(code = PICK_PRICE, onRun?: () => void) {
  const gym = await createGym({ now: NOW }, { APP_CODE: openCodeLoader(onRun) })
  const app = await openLockers(gym)
  let revision = app.detail.app.revision
  const draft = (next: string, reads?: Schemas['AppActionCode']['reads']) =>
    gym.staff<Detail>('PUT', `${app.path}/draft`, { revision, manifest: withCode(app.manifest, next, reads) })
  const release = async (next: string, reads?: Schemas['AppActionCode']['reads']) => {
    expect(await draft(next, reads)).toMatchObject({ status: 200 })
    const applied = await gym.staff<Detail>('POST', `${app.path}/apply`, { revision: revision + 1 })
    expect(applied.status).toBe(200)
    revision += 2
  }
  await release(code)
  const { data: entry } = await gym.staff<Entry>('POST', app.entries, { values: { number: 'A1', status: 'Free' } })
  const path = `${app.entries}/${entry.id}`
  const rent = (values: object = RENTAL, send = gym.staff) => send<Entry>('POST', `${path}/actions/rent`, { values })
  const values = async () => (await gym.staff<Entry[]>('GET', app.entries)).data[0]!.values
  return { ...app, gym, draft, release, rent, path, values }
}

const raw = async (gym: Awaited<ReturnType<typeof createGym>>, path: string, values: object) => {
  const init = { method: 'POST', headers: gym.staffHeaders, body: JSON.stringify({ values }) }
  return ((await (await gym.app.request(path, init, gym.env)).json()) as Schemas['ErrorResponse']).error
}

describe('app code', () => {
  it('picks one of the prices of the business', async () => {
    const { rent, gym } = await openCode()
    const cheapest = gym.gym.query('SELECT id FROM prices WHERE available = 1 AND archived_at IS NULL ORDER BY amount_minor LIMIT 1').get() as { id: string }
    const { status, data } = await rent()
    expect(status).toBe(200)
    expect(data.values).toMatchObject({ status: 'Rented', price: cheapest.id, ...RENTAL })
    expect(data.references.price).toMatchObject({ target: 'price', id: cheapest.id, name: expect.any(String) })
  })

  it('stops the action with a reason for staff', async () => {
    const { gym, path, values } = await openCode()
    const error = await raw(gym, `${path}/actions/rent`, { ...RENTAL, rented_until: '2026-01-01' })
    expect(error).toEqual({ code: 'action_refused', message: 'Choose a day after today.' })
    expect(await values()).toEqual({ number: 'A1', status: 'Free' })
  })

  it('changes nothing when the code fails or sets what it may not', async () => {
    const { release, rent, values } = await openCode()
    const bodies = [
      'throw new Error("no")',
      'return null',
      'return { set: { status: "Free" } }',
      'return { set: { price: 5 } }',
      'return { set: { price: "00000000-0000-4000-9000-000000000999" } }',
      'return { set: { trainer: "00000000-0000-4000-9000-000000000999" } }',
      'return { set: {}, refuse: "both" }',
      'return { refuse: " " }',
      'return { set: { notes: "x".repeat(100000) } }',
    ]
    for (const body of bodies) {
      await release(`export default { rent() { ${body} } }`)
      expect(await rent()).toMatchObject({ status: 422, code: 'code_failed' })
      expect(await values()).toEqual({ number: 'A1', status: 'Free' })
    }
  })

  it('only takes a price that the business offers now', async () => {
    const { gym, rent, release } = await openCode()
    await release(`export default { rent: () => ({ set: { price: '${TICKET_PRICE_ID}' } }) }`)
    gym.gym.exec(`UPDATE prices SET available = 0 WHERE id = '${TICKET_PRICE_ID}'`)
    expect(await rent()).toMatchObject({ status: 422, code: 'code_failed' })
    await release(`export default { rent: () => ({ set: { price: '${MEMBERSHIP_PRICE_ID}' } }) }`)
    expect((await rent()).data.values.price).toBe(MEMBERSHIP_PRICE_ID)
  })

  it('lists the same prices for staff, with those of program tickets', async () => {
    const { gym } = await openCode()
    const { status, data } = await gym.staff<Schemas['OfferedPrice'][]>('GET', '/staff/prices')
    expect(status).toBe(200)
    expect(data.map(({ id }) => id)).toEqual(expect.arrayContaining([MEMBERSHIP_PRICE_ID, TICKET_PRICE_ID]))
    gym.gym.exec(`UPDATE prices SET available = 0 WHERE id = '${TICKET_PRICE_ID}'`)
    const left = await gym.staff<Schemas['OfferedPrice'][]>('GET', '/staff/prices')
    expect(left.data.map(({ id }) => id)).not.toContain(TICKET_PRICE_ID)
    expect((await gym.staffWith(['members:read'])('GET', '/staff/prices')).status).toBe(403)
  })

  it('gives up when the entry changed while the code ran', async () => {
    let change: (() => void) | undefined
    const { gym, rent, values } = await openCode(PICK_PRICE, () => change?.())
    change = () => gym.gym.exec(`UPDATE object_records SET "values" = '{"number":"A1","status":"Free","notes":"New"}' WHERE handle = 'a1'`)
    expect(await rent()).toMatchObject({ status: 409, code: 'version_conflict' })
    expect(await values()).toEqual({ number: 'A1', status: 'Free', notes: 'New' })
  })

  it('gives the code only what the person may read', async () => {
    const { gym, rent, release } = await openCode()
    const clerk = gym.staffWith(['members:read', 'members:create'])
    expect((await rent(RENTAL, clerk)).status).toBe(403)
    await release('export default { rent: (input) => ({ set: { notes: Object.keys(input).join() } }) }', [])
    expect((await rent(RENTAL, clerk)).data.values.notes).toBe('entry,answers,today')
  })

  it('refuses a draft whose code would not work', async () => {
    const { draft, gym, path, manifest, detail } = await openCode()
    for (const code of ['export default {', 'export default {}', 'export const rent = 1', 'export default { rent: 1 }']) {
      expect(await draft(code)).toMatchObject({ status: 422, code: 'validation_failed' })
    }
    const next = withCode(manifest, PICK_PRICE)
    const [object] = next.objects
    const { code: _code, ...bare } = next
    const automation = { id: 'auto', start: { kind: 'added' }, action: 'rent' } as const
    const twice = object!.actions!.map((action) => ({ ...action, ...(action.code ? { code: { reads: [], sets: ['member'] }, asks: ['member'] } : {}) }))
    const wrong = [bare, { ...manifest, code: PICK_PRICE }, { ...next, objects: [{ ...object!, automations: [automation] }] }, { ...next, objects: [{ ...object!, actions: twice }] }]
    for (const bad of wrong) {
      const saved = await gym.staff('PUT', `/staff/apps/${detail.app.id}/draft`, { revision: detail.app.revision + 2, manifest: bad })
      expect(saved).toMatchObject({ status: 422, code: 'validation_failed' })
    }
    expect(path).toContain('/entries/')
  })

  it('checks the app before it runs the code of a draft', async () => {
    let runs = 0
    const { gym, manifest, detail } = await openCode(PICK_PRICE, () => { runs += 1 })
    const before = runs
    const body = { revision: 1, manifest: withCode(manifest, 'export default {') }
    expect(await gym.staff('PUT', `/staff/apps/${detail.app.id}/draft`, body)).toMatchObject({ status: 409, code: 'version_conflict' })
    expect((await gym.staff('PUT', '/staff/apps/00000000-0000-4000-9000-000000000999/draft', body)).status).toBe(404)
    expect(runs).toBe(before)
  })

  it('takes any offered price, however many the business has', async () => {
    const { gym, rent, release } = await openCode()
    const names = gym.gym.query("SELECT name FROM pragma_table_info('prices')").all() as { name: string }[]
    const changed: Record<string, string> = { id: "'many-' || i", amount_minor: 'i' }
    const copied = names.map(({ name }) => changed[name] ?? `p.${name}`).join(', ')
    gym.gym.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 210)
      INSERT INTO prices SELECT ${copied} FROM n, prices p WHERE p.id = '${MEMBERSHIP_PRICE_ID}'`)
    expect((await gym.staff<Schemas['OfferedPrice'][]>('GET', '/staff/prices')).data).toHaveLength(200)
    await release(`export default { rent: () => ({ set: { price: 'many-210' } }) }`)
    expect((await rent()).status).toBe(200)
  })

  it('lists code as a change of the draft', async () => {
    const { draft } = await openCode()
    const { data } = await draft(`${PICK_PRICE}\n`)
    expect(data.changes).toEqual([{ action: 'changed', subject: 'code', name: 'code', parent: null, entry_count: null }])
  })

  it('does not run while the feature is off or the sandbox is missing', async () => {
    const { gym, rent, draft, values } = await openCode()
    gym.directory.exec("UPDATE features SET state = 'off' WHERE key = 'app_code'")
    expect(await rent()).toMatchObject({ status: 503, code: 'code_unavailable' })
    expect(await draft(PICK_PRICE)).toMatchObject({ status: 503, code: 'code_unavailable' })
    expect(await values()).toEqual({ number: 'A1', status: 'Free' })
    const bare = await createGym()
    const { sqlite, storage } = createTestStorage()
    applyMigrations(storage, loadOrganizationMigrations(), { nowIso: NOW_ISO, restorePoint: null })
    const caller: ToolCaller = { organizationId: CHAINSAW_ID, userId: KENNEDY_ID, permissions: ['settings:manage'], nowIso: NOW_ISO, timezone: 'Asia/Kuala_Lumpur' }
    const runtime = createOrganizationRuntime(bare.env, storage, () => NOW)
    const { data } = await gym.staff<Schemas['AppBlueprint'][]>('GET', '/staff/app-blueprints')
    const check = runtime.runPromise(runAppTool(caller, 'check_manifest', { manifest: withCode(data[0]!.manifest, PICK_PRICE) }))
    expect(await check.catch((error: unknown) => error)).toMatchObject({ status: 503, code: 'code_unavailable' })
    sqlite.close()
  })

  it('lets an agent try the code without saving', async () => {
    const { gym, manifest } = await openCode()
    const { storage } = createTestStorage()
    applyMigrations(storage, loadOrganizationMigrations(), { nowIso: NOW_ISO, restorePoint: null })
    const runtime = createOrganizationRuntime(gym.env, storage, () => NOW)
    const permissions: Permission[] = ['settings:manage', 'products:read']
    const caller: ToolCaller = { organizationId: CHAINSAW_ID, userId: KENNEDY_ID, permissions, nowIso: NOW_ISO, timezone: 'Asia/Kuala_Lumpur' }
    const code = 'export default { rent: ({ answers }) => answers.rented_until ? { set: { notes: answers.rented_until } } : { refuse: "Choose a day." } }'
    const attempt = (answers: object, source = code, from = caller, sample: object = {}) => {
      const input = { manifest: withCode(manifest, source), object_type: 'locker', action: 'rent', values: { number: 'A1' }, answers, ...sample }
      return runtime.runPromise(runAppTool(from, 'try_action', input)).catch((error: unknown) => error)
    }
    expect(await attempt({ rented_until: '2027-03-01' })).toEqual({ set: { notes: '2027-03-01' }, emptied: [] })
    expect(await attempt({})).toEqual({ refused: 'Choose a day.' })
    expect(await attempt({ number: 'A2' })).toMatchObject({ code: 'answers_invalid' })
    const madeUp = 'export default { rent: () => ({ set: { price: "00000000-0000-4000-9000-000000000999" } }) }'
    expect(await attempt({}, madeUp)).toMatchObject({ code: 'code_failed' })
    const listPrices = 'export default { rent: ({ prices }) => ({ set: { notes: `${prices.length} prices` } }) }'
    expect(await attempt({}, listPrices)).toEqual({ set: { notes: '0 prices' }, emptied: [] })
    const price = { id: '00000000-0000-4000-9000-000000000999', product: 'Locker', variant: 'Small', label: 'Month', amount_minor: 900, currency: 'MYR', duration_days: 30 }
    expect(await attempt({}, madeUp, caller, { prices: [price] })).toEqual({ set: { price: price.id }, emptied: [] })
    const today = 'export default { rent: ({ today }) => ({ set: { notes: today } }) }'
    const late = { ...caller, nowIso: '2026-12-14T20:00:00.000Z' }
    expect(await attempt({}, today, late)).toEqual({ set: { notes: '2026-12-15' }, emptied: [] })
  })
})
