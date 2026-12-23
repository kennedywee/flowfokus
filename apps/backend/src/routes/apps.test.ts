import { afterEach, describe, expect, it } from 'bun:test'
import type { Permission, Schemas } from '@flowfokus/api'
import type { ToolCaller } from '../organization/domain/apps/define-tool.ts'
import { listAppTools, runAppTool } from '../organization/domain/apps/tools.ts'
import { archiveApp, applyDraft, BLUEPRINTS, restoreVersion } from '../organization/domain/apps/index.ts'
import { applyMigrations } from '../organization/db/migrator.ts'
import { createOrganizationRuntime } from '../organization/runtime.ts'
import { openLockers, startLockers } from '../test/apps.ts'
import { closeGyms, createGym, KENNEDY_ID, MEMBER_ID, NOW, NOW_ISO, PROGRAM_ID } from '../test/gym.ts'
import { CHAINSAW_ID, loadOrganizationMigrations } from '../test/platform.ts'
import { createTestStorage } from '../test/storage.ts'

afterEach(closeGyms)

type Detail = Schemas['AppDetail']
type Entry = Schemas['ObjectEntry']
type Manifest = Schemas['AppManifest']
type Page = Schemas['AppPageView']

const IRONGATE_MEMBER_ID = '00000000-0000-4000-8000-00000000ffff'

const withoutStatus = (manifest: Manifest): Manifest => ({
  ...manifest,
  objects: manifest.objects.map(({ type, name, fields }) => ({ type, name, fields: fields.filter(({ id }) => id !== 'status') })),
  pages: [{ slug: 'lockers', title: 'Lockers', blocks: [{ kind: 'table', title: 'All', object_type: 'locker', columns: ['number'] }] }],
})

describe('gym apps', () => {
  it('goes from a blueprint to a page that staff use', async () => {
    const gym = await createGym()
    const { detail } = await startLockers(gym)
    expect(detail).toMatchObject({ app: { slug: 'locker-rentals', live_version: null, has_draft: true }, live: null })
    expect(detail.versions).toMatchObject([{ number: 1, status: 'draft', source: 'blueprint', created_by_name: 'Kennedy Wee' }])
    expect((await gym.staff<Schemas['StaffOrganization']>('GET', '/staff/organization')).data.apps).toEqual([])
    expect((await gym.staff('GET', '/staff/app-pages/locker-rentals/lockers')).status).toBe(404)
    const preview = await gym.staff<Page>('GET', '/staff/app-pages/locker-rentals/lockers?draft=true')
    expect(preview.data).toMatchObject({ draft: true, blocks: [{ metric: { value: 0 } }, {}, { table: { object_id: null } }] })

    const applied = await gym.staff<Detail>('POST', `/staff/apps/${detail.app.id}/apply`, { revision: 1 })
    expect(applied.data).toMatchObject({ app: { live_version: 1, has_draft: false, revision: 2 }, draft: null, changes: [] })
    expect((await gym.staff<Schemas['StaffOrganization']>('GET', '/staff/organization')).data.apps).toEqual([
      { slug: 'locker-rentals', name: 'Locker rentals', icon: 'item', pages: [{ slug: 'lockers', title: 'Lockers' }] },
    ])
  })

  it('counts, filters, and names the records that entries point at', async () => {
    const gym = await createGym()
    const { page, entries } = await openLockers(gym)
    const rented = { number: 'A1', status: 'Rented', member: MEMBER_ID }
    expect((await gym.staff('POST', entries, { values: rented })).status).toBe(201)
    await gym.staff('POST', entries, { values: { number: 'A2', status: 'Free' } })
    const { blocks } = await page()
    expect(blocks.map(({ metric }) => metric?.value)).toEqual([1, 1, undefined])
    const [first] = blocks[2]!.table!.entries
    expect(first!.references.member).toMatchObject({ target: 'member', id: MEMBER_ID })

    const panels = await gym.staff<Schemas['AppPanel'][]>('GET', `/staff/members/${MEMBER_ID}/app-panels`)
    expect(panels.data).toMatchObject([{ app_name: 'Locker rentals', table: { entries: [{ display_name: 'A1' }] } }])
    expect((await gym.staff('GET', `/staff/members/${PROGRAM_ID}/app-panels`)).status).toBe(404)
  })

  it('refuses a reference to a record of another business or another kind', async () => {
    const gym = await createGym()
    const { entries } = await openLockers(gym)
    gym
      .organization('00000000-0000-4000-8000-000000000101')
      .sqlite.query('INSERT INTO members (id, organization_id, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(IRONGATE_MEMBER_ID, '00000000-0000-4000-8000-000000000101', 'Else', 'else@example.test', NOW_ISO, NOW_ISO)
    gym.gym
      .query('INSERT INTO members (id, organization_id, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(IRONGATE_MEMBER_ID, '00000000-0000-4000-8000-000000000101', 'Else', 'else@example.test', NOW_ISO, NOW_ISO)
    for (const member of [IRONGATE_MEMBER_ID, PROGRAM_ID, 'nobody', 5]) {
      const refused = await gym.staff('POST', entries, { values: { number: 'A1', status: 'Free', member } })
      expect(refused).toMatchObject({ status: 422, code: 'answers_invalid' })
    }
  })

  it('brings entries back when a version is restored', async () => {
    const gym = await createGym()
    const { path, manifest, page, entries } = await openLockers(gym)
    const { data: entry } = await gym.staff<Entry>('POST', entries, { values: { number: 'A1', status: 'Rented', member: MEMBER_ID } })
    const saved = await gym.staff<Detail>('PUT', `${path}/draft`, { revision: 2, manifest: withoutStatus(manifest) })
    expect(saved.data.changes).toMatchObject([
      { action: 'removed', subject: 'field', name: 'Status', parent: 'Locker' },
      { action: 'removed', subject: 'rule', name: 'Number is unique', parent: 'Locker' },
      { action: 'removed', subject: 'rule', name: 'Member is needed when Status is Rented', parent: 'Locker' },
      { action: 'removed', subject: 'action', name: 'Rent', parent: 'Locker' },
      { action: 'removed', subject: 'action', name: 'Release', parent: 'Locker' },
      { action: 'changed', subject: 'page', name: 'Lockers' },
    ])
    expect((await page()).blocks).toHaveLength(3)
    await gym.staff('POST', `${path}/apply`, { revision: 3 })
    expect((await page()).blocks).toHaveLength(1)
    await gym.staff('PATCH', `${entries}/${entry.id}`, { values: { number: 'B1' } })

    const restored = await gym.staff<Detail>('POST', `${path}/restore`, { revision: 4, version: 1 })
    expect(restored.data.versions).toMatchObject([
      { number: 3, status: 'live', restored_from: 1 },
      { number: 2, status: 'past' },
      { number: 1, status: 'past' },
    ])
    expect((await page()).blocks[2]!.table!.entries).toMatchObject([{ values: { number: 'B1', status: 'Rented' } }])
  })

  it('archives an app with its objects, and restores both', async () => {
    const gym = await createGym()
    const { path, entries } = await openLockers(gym)
    await gym.staff('POST', entries, { values: { number: 'A1', status: 'Free' } })
    await gym.staff('POST', `${path}/archive`, { revision: 2 })
    expect((await gym.staff('GET', entries)).status).toBe(404)
    expect((await gym.staff('GET', '/staff/app-pages/locker-rentals/lockers')).status).toBe(404)
    expect((await gym.staff<Schemas['AppSummary'][]>('GET', '/staff/apps')).data).toMatchObject([{ live_version: null }])
    expect((await gym.staff<Detail>('GET', path)).data).toMatchObject({ live: null, versions: [{ number: 1, status: 'past' }] })
    expect((await gym.staff('POST', `${path}/restore`, { revision: 3, version: 1 })).status).toBe(200)
    expect((await gym.staff<Entry[]>('GET', entries)).data).toHaveLength(1)
  })

  it('previews the kept entries of an object that comes back', async () => {
    const gym = await createGym()
    const { path, manifest, page, entries } = await openLockers(gym)
    await gym.staff('POST', entries, { values: { number: 'A1', status: 'Free' } })
    const other = JSON.parse(JSON.stringify(withoutStatus(manifest)).replaceAll('"locker"', '"box"')) as Manifest
    await gym.staff('PUT', `${path}/draft`, { revision: 2, manifest: { ...other, member_panels: [] } })
    expect((await gym.staff('POST', `${path}/apply`, { revision: 3 })).status).toBe(200)
    expect((await page()).blocks[0]!.table!.entries).toEqual([])
    await gym.staff('PUT', `${path}/draft`, { revision: 4, manifest })
    expect((await page('?draft=true')).blocks[2]!.table!.entries).toMatchObject([{ display_name: 'A1' }])
  })

  it('shows and changes only what the role allows', async () => {
    const gym = await createGym()
    const { path, manifest, entries } = await openLockers(gym)
    await gym.staff('POST', entries, { values: { number: 'A1', status: 'Free' } })
    await gym.staff('PUT', `${path}/draft`, { revision: 2, manifest })
    const live = '/staff/app-pages/locker-rentals/lockers'
    const draft = `${live}?draft=true`
    const panels = `/staff/members/${MEMBER_ID}/app-panels`
    const entry = { values: { number: 'A2', status: 'Free' } }

    const reader = gym.staffWith(['members:read'])
    expect((await reader('GET', live)).status).toBe(200)
    expect((await reader('GET', panels)).status).toBe(200)
    expect((await reader('GET', draft)).status).toBe(403)
    expect((await reader('GET', path)).status).toBe(403)
    expect((await reader('POST', `${path}/apply`, { revision: 3 })).status).toBe(403)
    expect((await reader('POST', entries, entry)).status).toBe(403)
    expect((await gym.staffWith(['members:read', 'members:create'])('POST', entries, entry)).status).toBe(201)

    const manager = gym.staffWith(['settings:manage'])
    const preview = await manager<Page>('GET', draft)
    expect(preview.data.blocks[2]!.table!.entries).toEqual([])
    expect((await manager('GET', live)).status).toBe(403)
    expect((await manager('GET', panels)).status).toBe(403)
    expect((await manager<Schemas['StaffOrganization']>('GET', '/staff/organization')).data).not.toHaveProperty('apps')
  })

  it('names a program only for a role that can read programs', async () => {
    const gym = await createGym()
    const fields = [{ label: 'Name', kind: 'text' }, { label: 'Program', kind: 'reference', reference_target: 'program' }]
    const { data: object } = await gym.staff<Schemas['ObjectDefinition']>('POST', '/staff/objects', { name: 'Kit', fields })
    const [name, program] = object.fields
    const entries = `/staff/objects/${object.id}/entries`
    await gym.staff('POST', entries, { values: { [name!.id]: 'Bag', [program!.id]: PROGRAM_ID } })
    const [shown] = (await gym.staff<Entry[]>('GET', entries)).data
    expect(shown!.references[program!.id]).toMatchObject({ target: 'program', id: PROGRAM_ID })
    const [hidden] = (await gym.staffWith(['members:read', 'settings:manage'])<Entry[]>('GET', entries)).data
    expect(hidden!.references).toEqual({})
  })

  it('stops at ten apps, and makes room when one is archived', async () => {
    const gym = await createGym()
    const { path } = await openLockers(gym)
    const start = () => gym.staff('POST', '/staff/apps', { blueprint: 'locker-rentals' })
    for (let n = 2; n <= 10; n += 1) expect((await start()).status).toBe(201)
    expect((await start()).status).toBe(422)
    await gym.staff('POST', `${path}/archive`, { revision: 2 })
    expect((await start()).status).toBe(201)
    expect((await gym.staff('POST', `${path}/restore`, { revision: 3, version: 1 })).status).toBe(422)
  })

  it('refuses a write that did not read the latest change', async () => {
    const gym = await createGym()
    const { path, manifest } = await openLockers(gym)
    const stale = { revision: 1, version: 1, manifest }
    for (const [method, action] of [['PUT', 'draft'], ['POST', 'apply'], ['POST', 'restore'], ['POST', 'archive'], ['POST', 'draft/discard']]) {
      expect(await gym.staff(method!, `${path}/${action}`, stale)).toMatchObject({ status: 409, code: 'version_conflict' })
    }
  })

  it('throws away a draft, and with it an app that was never live', async () => {
    const gym = await createGym()
    const { path } = await startLockers(gym)
    expect((await gym.staff('POST', `${path}/draft/discard`, { revision: 1 })).status).toBe(200)
    expect((await gym.staff('GET', '/staff/apps')).data).toEqual([])
  })

  it('keeps types apart across apps, forms, and metaobjects', async () => {
    const gym = await createGym()
    await gym.staff('POST', '/staff/objects', { name: 'Locker', fields: [{ label: 'Name', kind: 'text' }] })
    const { manifest, path } = await startLockers(gym)
    expect(manifest.objects[0]!.type).toBe('locker-2')
    expect(manifest.pages[0]!.blocks.every(({ object_type }) => object_type === 'locker-2')).toBe(true)
    const clash = JSON.parse(JSON.stringify(manifest).replaceAll('locker-2', 'locker')) as Manifest
    expect((await gym.staff('PUT', `${path}/draft`, { revision: 1, manifest: clash })).status).toBe(422)
  })

  it('leaves the objects of an app to the app', async () => {
    const gym = await createGym()
    const { entries } = await openLockers(gym)
    const object = entries.replace('/entries', '')
    expect((await gym.staff('GET', '/staff/objects')).data).toEqual([])
    expect((await gym.staff('PATCH', object, { name: 'Else' })).status).toBe(404)
    expect((await gym.staff('POST', `${object}/archive`)).status).toBe(404)
    gym.directory.exec("UPDATE features SET state = 'off' WHERE key = 'apps'")
    for (const path of [entries, `/staff/members/${MEMBER_ID}/app-panels`, '/staff/apps', '/staff/app-pages/locker-rentals/lockers']) {
      expect((await gym.staff('GET', path)).status).toBe(404)
    }
    expect((await gym.staff<Schemas['StaffOrganization']>('GET', '/staff/organization')).data).not.toHaveProperty('apps')
  })

  it('never lets a field change its kind, also after it was removed', async () => {
    const gym = await createGym()
    const { path, manifest } = await openLockers(gym)
    await gym.staff('PUT', `${path}/draft`, { revision: 2, manifest: withoutStatus(manifest) })
    await gym.staff('POST', `${path}/apply`, { revision: 3 })
    const next = withoutStatus(manifest)
    next.objects[0]!.fields.push({ id: 'status', label: 'Status', kind: 'number', required: false, options: [] })
    expect((await gym.staff('PUT', `${path}/draft`, { revision: 4, manifest: next })).status).toBe(422)
  })

  type Break = (manifest: Manifest) => unknown
  const breaks: [string, Break][] = [
    ['an unknown key', (m) => ({ ...m, script: 'alert(1)' })],
    ['a later schema version', (m) => ({ ...m, schema_version: 2 })],
    ['no pages', (m) => ({ ...m, pages: [] })],
    ['a blank name', (m) => ({ ...m, name: ' ' })],
    ['an object without a text field', (m) => ({ ...m, objects: [{ ...m.objects[0]!, fields: m.objects[0]!.fields.slice(1) }] })],
    ['an object twice', (m) => ({ ...m, objects: [...m.objects, ...m.objects] })],
    ['a page twice', (m) => ({ ...m, pages: [...m.pages, ...m.pages] })],
    ['a block about another object', (m) => ({ ...m, pages: [{ ...m.pages[0]!, blocks: [{ kind: 'metric', title: 'Sales', object_type: 'sale' }] }] })],
    ['a filter value that is no option', (m) => ({ ...m, pages: [{ ...m.pages[0]!, blocks: [{ kind: 'metric', title: 'Lost', object_type: 'locker', filter: { field: 'status', value: 'Lost' } }] }] })],
    ['an unknown column', (m) => ({ ...m, pages: [{ ...m.pages[0]!, blocks: [{ kind: 'table', title: 'All', object_type: 'locker', columns: ['colour'] }] }] })],
    ['a panel that points at no member', (m) => ({ ...m, member_panels: [{ ...m.member_panels[0]!, reference_field: 'notes' }] })],
  ]
  it.each(breaks)('refuses an app with %s', async (_, change) => {
    const gym = await createGym()
    const { path, manifest } = await startLockers(gym)
    const refused = await gym.staff('PUT', `${path}/draft`, { revision: 1, manifest: change(manifest) })
    expect(refused).toMatchObject({ status: 422, code: 'validation_failed' })
  })

  it('keeps references out of forms', async () => {
    const gym = await createGym()
    const fields = [{ label: 'Coach', kind: 'reference', reference_target: 'member' }]
    expect((await gym.staff('POST', '/staff/forms', { name: 'Waiver', fields, asked: 'once' })).status).toBe(422)
    const named = [{ label: 'Name', kind: 'text' }, ...fields]
    const object = await gym.staff<Schemas['ObjectDefinition']>('POST', '/staff/objects', { name: 'Coach', fields: named })
    expect(object.data.fields[1]).toMatchObject({ kind: 'reference', reference_target: 'member' })
    const moved = object.data.fields.map((field) => (field.reference_target ? { ...field, reference_target: 'program' } : field))
    expect((await gym.staff('PATCH', `/staff/objects/${object.data.id}`, { fields: moved })).status).toBe(422)
  })
})

const failureOf = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error)

describe('app tools for an agent', () => {
  async function createAgent(permissions: Permission[] = ['settings:manage', 'members:read']) {
    const gym = await createGym()
    const { sqlite, storage } = createTestStorage()
    applyMigrations(storage, loadOrganizationMigrations(), { nowIso: NOW_ISO, restorePoint: null })
    const runtime = createOrganizationRuntime(gym.env, storage, () => NOW)
    const caller: ToolCaller = { organizationId: CHAINSAW_ID, userId: KENNEDY_ID, permissions, nowIso: NOW_ISO, timezone: 'Asia/Kuala_Lumpur' }
    return { gym, sqlite, runtime, caller, call: (name: string, input: unknown) => runtime.runPromise(runAppTool(caller, name, input)) }
  }

  it('drafts an app, and leaves going live to a person', async () => {
    const { runtime, call, sqlite } = await createAgent()
    const [blueprint] = (await call('list_blueprints', {})) as Schemas['AppBlueprint'][]
    expect(await call('check_manifest', { manifest: blueprint!.manifest })).toEqual({ ok: true })
    const { app_id } = (await call('create_app_draft', { manifest: blueprint!.manifest })) as { app_id: string }
    expect(await call('get_app', { app_id })).toMatchObject({ live: null, versions: [{ status: 'draft', source: 'agent' }] })
    const saved = await call('save_app_draft', { app_id, revision: 1, manifest: { ...blueprint!.manifest, name: 'Lockers' } })
    expect(saved).toMatchObject({ app_id, name: 'Lockers', revision: 2 })

    const actor = { userId: KENNEDY_ID, source: 'agent' } as const
    for (const write of [applyDraft, archiveApp, restoreVersion]) {
      const body = { revision: 2, version: 1 }
      expect(await failureOf(runtime.runPromise(write(CHAINSAW_ID, app_id, body, actor, NOW_ISO)))).toMatchObject({ status: 403 })
    }
    expect(sqlite.query('SELECT count(*) AS n FROM object_definitions').get()).toEqual({ n: 0 })
  })

  it('offers no tool that changes what is live, and none without permission', async () => {
    expect(listAppTools(['settings:manage']).map(({ name }) => name)).toEqual([
      'open_page',
      'draft_form',
      'draft_metaobject',
      'draft_product',
      'draft_program',
      'inspect_workspace',
      'list_blueprints',
      'list_apps',
      'get_app',
      'check_manifest',
      'try_action',
      'try_screen',
      'create_app_draft',
      'save_app_draft',
    ])
    expect(listAppTools(['members:read'])).toEqual([])
    const { call } = await createAgent(['members:read'])
    expect(await failureOf(call('list_apps', {}))).toMatchObject({ status: 403 })
  })

  it('describes the input of every tool as an object', () => {
    for (const { input_schema } of listAppTools(['settings:manage'])) expect(input_schema).toMatchObject({ type: 'object' })
  })

  it.each(['apps', 'assistant'])('does nothing while %s is off', async (key) => {
    const { gym, call, sqlite } = await createAgent()
    gym.directory.query("UPDATE features SET state = 'off' WHERE key = ?").run(key)
    const [blueprint] = BLUEPRINTS
    for (const [name, input] of [['list_apps', {}], ['create_app_draft', { manifest: blueprint!.manifest }]] as const) {
      expect(await failureOf(call(name, input))).toMatchObject({ status: 404 })
    }
    expect(sqlite.query('SELECT count(*) AS n FROM apps').get()).toEqual({ n: 0 })
  })

  it('says what is wrong with a manifest', async () => {
    const { call } = await createAgent()
    const [blueprint] = (await call('list_blueprints', {})) as Schemas['AppBlueprint'][]
    const [object] = blueprint!.manifest.objects
    const broken = { ...blueprint!.manifest, name: ' ', objects: [{ ...object!, name: '' }] }
    for (const name of ['check_manifest', 'create_app_draft']) {
      const failure = (await failureOf(call(name, { manifest: broken }))) as { details: Record<string, string[]> }
      expect(Object.keys(failure.details).sort()).toEqual(['name', 'objects.0.name'])
    }
    expect(await failureOf(call('get_app', { app: 1 }))).toMatchObject({ status: 422, details: { app_id: [expect.any(String)] } })
    expect(await failureOf(call('get_app', null))).toMatchObject({ details: { input: [expect.any(String)] } })
    const documented = JSON.stringify(listAppTools(['settings:manage']).find(({ name }) => name === 'check_manifest'))
    expect(documented).toContain('member_panels')
    expect(await failureOf(call('apply_app', {}))).toMatchObject({ status: 404 })
  })
})
