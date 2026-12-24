import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { BLUEPRINTS } from '../organization/domain/apps/index.ts'
import { runAppTool } from '../organization/domain/apps/tools.ts'
import { createOrganizationRuntime } from '../organization/runtime.ts'
import type { ApiError } from '../http/errors.ts'
import { openCodeLoader } from '../test/code.ts'
import { startLockers } from '../test/apps.ts'
import { closeGyms, createGym, KENNEDY_ID, NOW, NOW_ISO } from '../test/gym.ts'
import { CHAINSAW_ID, createMigratedStorage } from '../test/platform.ts'

afterEach(closeGyms)

type Detail = Schemas['AppDetail']
type Page = Schemas['AppPageView']

const OWN = `import { Button, Stack, useState } from "flowfokus"
export default function Own({ entries, app }: { entries: any[]; app: any }) {
  const [count, setCount] = useState(entries.length)
  return <Stack>{count} lockers<Button onClick={() => app.add("entries")}>Add</Button></Stack>
}`

const failureOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => expect.unreachable(),
    (failure: ApiError) => failure,
  )
  return { status: error.status, details: error.details as Record<string, string[]> }
}

async function openTools(settings: object = {}) {
  const gym = await createGym({ now: NOW }, { APP_CODE: openCodeLoader() })
  const runtime = createOrganizationRuntime({ ...gym.env, ...settings }, createMigratedStorage().storage, () => NOW)
  const caller = { organizationId: CHAINSAW_ID, userId: KENNEDY_ID, permissions: ['settings:manage' as const], nowIso: NOW_ISO, timezone: 'Asia/Kuala_Lumpur' }
  return (name: string, input: unknown) => runtime.runPromise(runAppTool(caller, name, input))
}

const [LOCKERS] = BLUEPRINTS
const withView = (source: string) => ({ ...LOCKERS!.manifest, views: [{ id: 'locker_wall', source }] })

async function open() {
  const gym = await createGym({ now: NOW }, { APP_CODE: openCodeLoader() })
  const { path, manifest } = await startLockers(gym)
  const save = (source: string) => gym.staff<Detail>('PUT', `${path}/draft`, { revision: 1, manifest: { ...manifest, views: [{ id: 'locker_wall', source }] } })
  return { gym, path, save }
}

describe('a custom screen of an app', () => {
  it('goes from TSX to a module that only people of the business can load', async () => {
    const { gym, path, save } = await open()
    expect((await save(OWN)).status).toBe(200)
    const code = '/staff/app-views/locker-rentals/locker_wall'
    expect((await gym.staff('GET', code)).status).toBe(404)
    expect((await gym.staffWith(['members:read'])('GET', `${code}?draft=true`)).status).toBe(403)
    expect((await gym.staff('POST', `${path}/apply`, { revision: 2 })).status).toBe(200)
    const { status, data } = await gym.staff<Schemas['AppViewCode']>('GET', code)
    expect(status).toBe(200)
    expect(data.code).toStartWith('(function (h, Fragment, require,')
    expect(data.code).not.toContain(': any')
    expect((await gym.staffWith([])('GET', code)).status).toBe(403)

    const [block] = (await gym.staff<Page>('GET', '/staff/app-pages/locker-rentals/locker_wall')).data.blocks
    expect(block).toMatchObject({ table: null, screen: null, view: { view: 'locker_wall', problem: null, sources: [{ as: 'entries', table: { object_name: 'Locker' } }] } })
  })

  it('refuses code that cannot work, and says why', async () => {
    const call = await openTools()
    const component = (body: string) => `import { Badge, Ring, Style } from "flowfokus"\nexport default ({ entries, app }) => ${body}`
    const refused: [string, string][] = [
      ['import x from "react"\nexport default () => x', 'can only import from "flowfokus"'],
      ['import { Rocket } from "flowfokus"\nexport default () => <Rocket />', 'imports Rocket'],
      ['export const Own = () => null', 'default export'],
      ['export default () => <div', 'cannot be read'],
      [component('<b>{entries[0].name}</b>'), 'without entries'],
      [component('<Badge color="red">New</Badge>'), 'Badge has no prop color'],
      [component('<iframe src="/" />'), 'cannot use <iframe>'],
      [component('<div dangerouslySetInnerHTML={{ __html: "" }} />'), 'dangerouslySetInnerHTML'],
      [component('<a href="https://example.com">x</a>'), '<a> href cannot be used'],
      [component('<Style css={"@font-face { font-family: x }"} />'), 'cannot use @font-face'],
      [component('<Style css={".a { background: url(https://example.com/a.png) }"} />'), 'cannot load a file'],
      [component('<b>{String(app.goTo("sales"))}</b>'), 'works after a click'],
      [component('<b>{document.title}</b>'), 'does not draw'],
    ]
    for (const [source, problem] of refused) {
      const failure = await failureOf(call('create_app_draft', { manifest: withView(source) }))
      expect(failure.details['views.0.source']?.[0]).toContain(problem)
    }
  })

  it('can be switched off, and then only the ready-made ones work', async () => {
    const call = await openTools({ CUSTOM_VIEWS: 'false' })
    expect((await failureOf(call('create_app_draft', { manifest: withView(OWN) }))).details['views.0.source']?.[0]).toContain('switched off')
    expect(await call('read_view_guide', {})).toHaveProperty('problem')
    expect(await call('create_app_draft', { blueprint: 'locker-rentals' })).toMatchObject({ revision: 1 })
  })

  it('draws every ready-made screen without entries and with them', async () => {
    const call = await openTools()
    const samples: Record<string, object[]> = {
      $sessions: [{ id: 's1', name: 'Boxing', values: { name: 'Boxing', program: 'p1', date: '2026-12-14', time: '18:00', ends: '19:00', capacity: 12, booked: 2, free: 10 } }],
      $bookings: [
        { id: 'b1', name: 'Mia Tan', values: { member: 'm1', program: 'p1', session: 's1', date: '2026-12-14', time: '18:00', status: 'Booked' } },
        { id: 'b2', name: 'Guest', values: { program: 'p1', session: 's1', date: '2026-12-14', time: '18:00', status: 'Here' } },
      ],
      $members: [{ id: 'm1', name: 'Mia Tan', values: { membership: 'Active', avoid: 'Left knee', handicap: 0, goal: 'Strength', belt: 'Blue', care: 'Left knee' } }],
      $programs: [{ id: 'p1', name: 'Boxing', values: { course: true, room: 'Lotus' } }],
      room: [{ name: 'Lotus', values: { status: 'Ready' }, actions: ['start'] }],
      locker: [{ name: '12', values: { status: 'Rented', rented_until: '2026-12-01' }, names: { member: 'Mia Tan' }, actions: ['release'] }],
      buggy: [{ name: '3', values: { status: 'In' }, actions: ['rent'] }],
      grading: [{ name: 'Winter', values: { result: 'Planned', new_belt: 'Blue' }, names: { member: 'Mia Tan' } }],
      equipment: [{ name: 'Rower', values: { condition: 'Good' } }],
    }
    const says: Record<string, string> = { front_desk: 'Mia Tan', room_day: 'Lotus', tee_sheet_day: 'Mia Tan', buggy_wall: '3', locker_wall: 'Late since 2026-12-01', grading_board: 'Winter', equipment_board: 'Rower' }
    const drawn = new Set<string>()
    for (const { manifest } of BLUEPRINTS) {
      for (const block of manifest.pages.flatMap(({ blocks }) => blocks)) {
        if (block.kind !== 'view') continue
        const source = manifest.views!.find(({ id }) => id === block.view)!.source
        for (const filled of [false, true]) {
          const pick = (type: string) => (filled ? samples[type]! : [])
          const records = Object.fromEntries((block.reads ?? []).map(({ as, object_type: type }) => [as, pick(type)]))
          const answer = (await call('try_view', { source, entries: pick(block.object_type), records })) as { shows: string }
          expect(answer).toHaveProperty('shows')
          if (filled) expect(answer.shows).toContain(says[block.view]!)
        }
        drawn.add(block.view)
      }
    }
    expect([...drawn].sort()).toEqual(Object.keys(says).sort())
  })
})
