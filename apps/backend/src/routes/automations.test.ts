import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { openLockers } from '../test/apps.ts'
import {
  addMembers,
  closeGyms,
  createGym,
  LOCATION_ID,
  MEMBER_ID,
  OCCURRENCE_ID,
  PROGRAM_ID,
  sellMembership,
  testId,
} from '../test/gym.ts'
import { CHAINSAW_ID } from '../test/platform.ts'

afterEach(closeGyms)

type Detail = Schemas['AutomationDetail']
type Graph = Schemas['AutomationGraph']
type Node = Schemas['AutomationNode']
type Run = Schemas['AutomationRun']
type Trigger = Schemas['AutomationTrigger']

const email = (subject: string, change: Partial<Schemas['AutomationEmailNode']['settings']> = {}): Node => ({
  id: subject.toLowerCase().replace(/[^a-z]/g, ''),
  kind: 'send_email',
  settings: { category: 'service', subject, body: 'Hi {member_name}', ...change },
})
const wait = (days: number): Node => ({ id: `wait${days}`, kind: 'wait', settings: { days } })
const line = (trigger: Trigger, ...steps: Node[]): Graph => {
  const nodes: Node[] = [{ id: 'trigger', kind: 'trigger', settings: trigger }, ...steps]
  return { nodes, edges: steps.map(({ id }, index) => ({ from: nodes[index]!.id, to: id })) }
}

const JOINED: Trigger = { type: 'member.created' }
const BIRTHDAY: Trigger = { type: 'member.birthday', time: '09:00' }
const ending = (days: number): Trigger => ({ type: 'membership.ending', days, time: '09:00' })
const upcoming = (days: number): Trigger => ({ type: 'session.upcoming', days, time: '09:00' })
const WISHES = email('Happy birthday', { category: 'marketing' })

async function openGym(at = '2026-12-14T04:00:00.000Z') {
  const clock = { now: new Date(at) }
  const gym = await createGym(clock)
  gym.directory.exec("UPDATE organizations SET timezone = 'Asia/Kuala_Lumpur'")
  const { server } = gym.organization(CHAINSAW_ID)
  const send = async (method: string, path: string, body: object, status = 200) => {
    const answer = await gym.staff<Detail>(method, `/staff/automations${path}`, body)
    expect(answer.status).toBe(status)
    return answer.data
  }
  const start = async (graph: Graph, name = 'Reminder') => {
    const { automation } = await send('POST', '', { name }, 201)
    const path = `/${automation.id}`
    const saved = await send('PUT', `${path}/draft`, { revision: 1, name, graph })
    expect(saved.problems).toEqual([])
    await send('POST', `${path}/publish`, { revision: 2 })
    return { path, id: automation.id, detail: await send('POST', `${path}/switch`, { revision: 3, enabled: true }) }
  }
  const wake = async (time: string) => {
    clock.now = new Date(time)
    await server.alarm()
    await server.alarm()
  }
  const runs = async () => (await gym.staff<Run[]>('GET', '/staff/automation-runs')).data
  const addMember = async (name: string) => {
    const { status, data } = await gym.staff<Schemas['Member']>('POST', '/staff/members', { name, email: `${name.toLowerCase()}@example.test` })
    expect(status).toBe(201)
    return data.id
  }
  const setMember = (id: string, change: object) => gym.staff<Schemas['MemberDetail']>('PATCH', `/staff/members/${id}`, change)
  return { ...gym, clock, send, start, wake, runs, addMember, setMember }
}

const emailsOf = (runs: Run[]) => runs.flatMap(({ steps }) => steps.flatMap((step) => (step.email ? [step.email.subject] : [])))

describe('building an automation', () => {
  it('goes from a draft to a published automation that is on', async () => {
    const gym = await openGym()
    const created = await gym.send('POST', '', { name: '  Welcome   email ' }, 201)
    expect(created).toMatchObject({
      automation: { name: 'Welcome email', trigger: JOINED, enabled: false, published: false, has_draft: true, revision: 1, last_run: null },
      live: null,
      problems: [{ node_id: 'trigger', message: 'Add a step.' }],
    })
    const path = `/${created.automation.id}`
    const graph = line(JOINED, email('Welcome'))
    expect((await gym.staff('POST', `/staff/automations${path}/publish`, { revision: 1 })).status).toBe(422)
    expect((await gym.staff('POST', `/staff/automations${path}/switch`, { revision: 1, enabled: true })).status).toBe(422)
    await gym.send('PUT', `${path}/draft`, { revision: 1, name: 'Welcome', graph })
    expect((await gym.staff('PUT', `/staff/automations${path}/draft`, { revision: 1, name: 'Old', graph })).code).toBe('version_conflict')
    expect(await gym.send('POST', `${path}/publish`, { revision: 2 })).toMatchObject({ live: graph, draft: null, automation: { enabled: false } })
    await gym.send('POST', `${path}/switch`, { revision: 3, enabled: true })
    const { data } = await gym.staff<Schemas['AutomationSummary'][]>('GET', '/staff/automations')
    expect(data).toMatchObject([{ name: 'Welcome', enabled: true, published: true, has_draft: false, revision: 4 }])
  })

  it('keeps the live version until the draft is published', async () => {
    const gym = await openGym()
    const { path } = await gym.start(line(JOINED, email('Old')))
    const changed = await gym.send('PUT', `${path}/draft`, { revision: 4, name: 'Reminder', graph: line(JOINED, email('New')) })
    expect(changed.live).toEqual(line(JOINED, email('Old')))
    await gym.addMember('Before')
    await gym.wake('2026-12-14T04:00:01.000Z')
    await gym.send('POST', `${path}/publish`, { revision: 5 })
    await gym.addMember('After')
    await gym.wake('2026-12-14T04:00:02.000Z')
    expect(emailsOf(await gym.runs()).sort()).toEqual(['New', 'Old'])
  })

  it('names what is missing on each step', async () => {
    const gym = await openGym()
    const locker = await openLockers(gym)
    const { data: kit } = await gym.staff<Schemas['ObjectDefinition']>('POST', '/staff/objects', {
      name: 'Welcome kit',
      fields: [{ label: 'Name', kind: 'text', required: true }],
    })
    const { automation } = await gym.send('POST', '', { name: 'Reminder' }, 201)
    let revision = 1
    const problems = async (graph: Graph) => {
      const saved = await gym.send('PUT', `/${automation.id}/draft`, { revision, name: 'Reminder', graph })
      revision += 1
      return saved.problems.map(({ message }) => message)
    }
    const entry = (object_id: string | null): Node => ({ id: 'entry', kind: 'add_entry', settings: { object_id, adds: [] } })
    const renewed: Node = { id: 'renewed', kind: 'condition', settings: { check: 'membership_renewed' } }
    const empty: Node = { id: 'empty', kind: 'send_email', settings: { category: 'service', subject: ' ', body: '' } }
    expect(await problems(line(JOINED, empty))).toEqual(['Write a subject.', 'Write a message.'])
    expect(await problems(line(JOINED, email('Bye', { body: 'It ends on {end_date}' })))).toEqual(['{end_date} is not known here.'])
    expect(await problems(line(ending(7), email('Bye', { body: 'It ends on {end_date}' })))).toEqual([])
    expect(await problems(line(BIRTHDAY, email('Wishes')))).toEqual(['A birthday email is marketing.'])
    expect(await problems(line(JOINED, renewed))).toEqual(['Renewal can only be checked when a membership is ending.'])
    expect(await problems(line(JOINED, entry(null)))).toEqual(['Choose a metaobject.'])
    expect(await problems(line(JOINED, entry(locker.entries.split('/')[3]!)))).toEqual(['Choose a metaobject.'])
    expect(await problems(line(JOINED, entry(kit.id)))).toEqual(['The entry needs a value for Name.'])
    expect(await problems(line({ ...ending(7), product_ids: [testId(1)] } as Trigger, email('Bye')))).toEqual(['Choose memberships that exist.'])
    expect(await problems(line({ ...upcoming(1), program_ids: [testId(1)] } as Trigger, email('Bye')))).toEqual(['Choose programs that exist.'])
  })

  it.each(['constructor', '__proto__'])('names what is missing on a step called %s', async (id) => {
    const gym = await openGym()
    const { automation } = await gym.send('POST', '', { name: 'Reminder' }, 201)
    const graph = line(JOINED, { id, kind: 'send_email', settings: { category: 'service', subject: '', body: 'Hi' } })
    await gym.send('PUT', `/${automation.id}/draft`, { revision: 1, name: 'Reminder', graph })
    expect((await gym.staff('POST', `/staff/automations/${automation.id}/publish`, { revision: 2 })).status).toBe(422)
  })

  it('refuses a graph that is not a tree from one trigger', async () => {
    const gym = await openGym()
    const { automation } = await gym.send('POST', '', { name: 'Reminder' }, 201)
    const { nodes, edges } = line(JOINED, email('One'), email('Two'))
    const check: Node = { id: 'check', kind: 'condition', settings: { check: 'has_booking' } }
    const refused: unknown[] = [
      { nodes: nodes.slice(1), edges: edges.slice(1) },
      { nodes: [...nodes, { ...nodes[0], id: 'second' }], edges: [...edges, { from: 'two', to: 'second' }] },
      { nodes, edges: edges.slice(1) },
      { nodes, edges: [...edges, { from: 'two', to: 'one' }] },
      { nodes, edges: [{ from: 'one', to: 'two' }, { from: 'two', to: 'one' }] },
      { nodes, edges: [edges[0], { from: 'trigger', to: 'two' }] },
      { nodes, edges: [edges[0], { from: 'one', to: 'gone' }] },
      { nodes: [...nodes, nodes[1]], edges: [...edges, { from: 'two', to: 'one' }] },
      { nodes, edges: [edges[0], { ...edges[1], branch: 'yes' }] },
      { nodes: [nodes[0], check, nodes[1]], edges: [{ from: 'trigger', to: 'check' }, { from: 'check', to: 'one' }] },
      line({ type: 'membership.ending', days: 61, time: '09:00' }, email('One')),
      line({ type: 'member.birthday', time: '25:00' }, email('One')),
      line(JOINED, wait(0)),
      line(JOINED, { id: 'refund', kind: 'refund', settings: {} } as unknown as Node),
      null,
    ]
    for (const graph of refused) {
      const { status } = await gym.staff('PUT', `/staff/automations/${automation.id}/draft`, { revision: 1, name: 'Reminder', graph })
      expect({ graph, status }).toEqual({ graph, status: 422 })
    }
  })

  it('needs the right permissions and stays inside the business', async () => {
    const gym = await openGym()
    const { id, path } = await gym.start(line(JOINED, email('Welcome')))
    await openLockers(gym)
    expect((await gym.staffWith(['members:read'])('GET', '/staff/automations')).status).toBe(403)
    expect((await gym.staffWith(['settings:manage'])('GET', '/staff/automation-runs')).status).toBe(403)
    gym.gym.exec(`UPDATE automations SET organization_id = 'other' WHERE id = '${id}'`)
    expect((await gym.staff('GET', `/staff/automations${path}`)).status).toBe(404)
    expect((await gym.staff<unknown[]>('GET', '/staff/automations')).data).toEqual([])
  })
})

describe('a new member', () => {
  it('goes through emails, a wait, and a condition', async () => {
    const gym = await openGym()
    const graph: Graph = {
      nodes: [
        { id: 'trigger', kind: 'trigger', settings: JOINED },
        email('Welcome to {business_name}'),
        wait(3),
        { id: 'booked', kind: 'condition', settings: { check: 'has_booking' } },
        email('See you soon'),
        email('Book a class'),
      ],
      edges: [
        { from: 'trigger', to: 'welcometobusinessname' },
        { from: 'welcometobusinessname', to: 'wait3' },
        { from: 'wait3', to: 'booked' },
        { from: 'booked', to: 'seeyousoon', branch: 'yes' },
        { from: 'booked', to: 'bookaclass', branch: 'no' },
      ],
    }
    await gym.start(graph)
    const aina = await gym.addMember('Aina')
    const ben = await gym.addMember('Ben')
    await gym.wake('2026-12-14T04:00:01.000Z')
    const [first] = await gym.runs()
    expect(first).toMatchObject({
      status: 'waiting',
      finished_at: null,
      steps: [
        { kind: 'send_email', status: 'done', email: { subject: 'Welcome to Chainsaw', sent: false } },
        { kind: 'wait', status: 'waiting', continues_at: '2026-12-17T04:00:01.000Z' },
      ],
    })
    gym.gym.exec(`INSERT INTO bookings (id, organization_id, member_id, holder_member_id, occurrence_id, confirmed_at, created_at, updated_at)
      VALUES ('b1', '${CHAINSAW_ID}', '${aina}', '${aina}', '${OCCURRENCE_ID}', '2026-12-15T00:00:00.000Z', 'x', 'x')`)
    await gym.wake('2026-12-17T04:00:00.000Z')
    expect((await gym.runs()).map(({ status }) => status)).toEqual(['waiting', 'waiting'])
    await gym.wake('2026-12-17T04:00:01.000Z')
    const after = await gym.runs()
    const subjects = (id: string) => emailsOf(after.filter(({ member }) => member.id === id))
    expect(subjects(aina)).toEqual(['Welcome to Chainsaw', 'See you soon'])
    expect(subjects(ben)).toEqual(['Welcome to Chainsaw', 'Book a class'])
    expect(after.map(({ status }) => status)).toEqual(['done', 'done'])
    expect(after.find(({ member }) => member.id === aina)!.steps[2]).toMatchObject({ kind: 'condition', answer: 'yes' })
  })

  it('counts someone who joins online, and records the event without details', async () => {
    const gym = await openGym()
    await gym.start(line(JOINED, email('Welcome')))
    gym.directory.query('INSERT INTO users (id, workos_id, email, first_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(testId(900), 'user_racer_7', 'racer7@example.test', 'Racer', 'x', 'x')
    expect((await gym.member(7)('POST', '/member/join', { name: 'Racer Seven' })).status).toBe(200)
    await gym.wake('2026-12-14T04:00:01.000Z')
    expect(await gym.runs()).toMatchObject([{ status: 'done', member: { name: 'Racer Seven' } }])
    expect(gym.gym.query("SELECT actor_type, payload FROM events WHERE type = 'member.created'").all()).toEqual([{ actor_type: 'member', payload: '{}' }])
  })

  it('stays when its automations cannot start', async () => {
    const consoleLog = spyOn(console, 'log').mockImplementation(() => undefined)
    const gym = await openGym()
    await gym.start(line(JOINED, email('Welcome')))
    gym.gym.exec("CREATE TRIGGER no_runs BEFORE INSERT ON automation_runs BEGIN SELECT RAISE(ABORT, 'broken'); END")
    const id = await gym.addMember('Aina')
    consoleLog.mockRestore()
    expect(gym.count(`members WHERE id = '${id}'`)).toBe(1)
    expect(gym.count("events WHERE type = 'member.created'")).toBe(1)
  })

  it('starts nothing while the automation is off, and stops when it is turned off', async () => {
    const gym = await openGym()
    const { path } = await gym.start(line(JOINED, wait(2), email('Later')))
    await gym.addMember('Aina')
    await gym.wake('2026-12-14T04:00:01.000Z')
    await gym.send('POST', `${path}/switch`, { revision: 4, enabled: false })
    expect(await gym.runs()).toMatchObject([
      { status: 'stopped', steps: [{ kind: 'wait', status: 'skipped', reason: 'The automation was turned off.' }] },
    ])
    await gym.addMember('Ben')
    await gym.send('POST', `${path}/switch`, { revision: 5, enabled: true })
    await gym.wake('2026-12-20T04:00:00.000Z')
    expect(emailsOf(await gym.runs())).toEqual([])
    expect(await gym.runs()).toHaveLength(1)
  })

  it('finishes on the version that it started with', async () => {
    const gym = await openGym()
    const { path } = await gym.start(line(JOINED, wait(2), email('Old')))
    await gym.addMember('Aina')
    await gym.wake('2026-12-14T04:00:01.000Z')
    await gym.send('PUT', `${path}/draft`, { revision: 4, name: 'Reminder', graph: line(JOINED, email('New')) })
    await gym.send('POST', `${path}/publish`, { revision: 5 })
    await gym.wake('2026-12-16T04:00:01.000Z')
    expect(emailsOf(await gym.runs())).toEqual(['Old'])
  })

  it('stops when the automation is archived', async () => {
    const gym = await openGym()
    const { path } = await gym.start(line(JOINED, wait(2), email('Later')))
    await gym.addMember('Aina')
    await gym.wake('2026-12-14T04:00:01.000Z')
    await gym.send('POST', `${path}/archive`, { revision: 4 })
    expect((await gym.staff<unknown[]>('GET', '/staff/automations')).data).toEqual([])
    await gym.wake('2026-12-17T04:00:00.000Z')
    expect(await gym.runs()).toMatchObject([{ status: 'stopped' }])
  })

  it('waits while the business is deleted', async () => {
    const gym = await openGym()
    await gym.start(line(JOINED, email('Welcome')))
    await gym.addMember('Aina')
    gym.directory.exec("UPDATE organizations SET workos_deleted_at = '2026-12-14T00:00:00.000Z'")
    await gym.wake('2026-12-14T04:00:01.000Z')
    expect(gym.count('automation_run_steps')).toBe(0)
    gym.directory.exec('UPDATE organizations SET workos_deleted_at = NULL')
    await gym.wake('2026-12-15T04:00:01.000Z')
    expect(emailsOf(await gym.runs())).toEqual(['Welcome'])
  })

  it('forgets a finished run after 90 days', async () => {
    const gym = await openGym()
    await gym.start(line(JOINED, email('Welcome')))
    await gym.addMember('Aina')
    await gym.wake('2026-12-14T04:00:01.000Z')
    gym.clock.now = new Date('2027-03-15T04:00:02.000Z')
    await gym.addMember('Ben')
    expect((await gym.runs()).map(({ member }) => member.name)).toEqual(['Ben'])
    expect(gym.count('automation_run_steps')).toBe(0)
  })
})

describe('a birthday', () => {
  it('sends wishes at the chosen time, once a year, and not to a member who opted out', async () => {
    const gym = await openGym()
    const [aina, ben, chen] = [await gym.addMember('Aina'), await gym.addMember('Ben'), await gym.addMember('Chen')]
    expect((await gym.setMember(aina, { birthday: '1995-12-20' })).data).toMatchObject({ birthday: '1995-12-20', marketing_opt_out: false })
    expect((await gym.setMember(ben, { birthday: '1990-12-20', marketing_opt_out: true })).data.marketing_opt_out).toBe(true)
    await gym.setMember(chen, { birthday: '1990-12-21' })
    await gym.start(line(BIRTHDAY, WISHES))
    await gym.wake('2026-12-20T00:59:59.000Z')
    expect(await gym.runs()).toEqual([])
    await gym.wake('2026-12-20T01:00:00.000Z')
    const runs = await gym.runs()
    expect(runs).toHaveLength(2)
    expect(runs.find(({ member }) => member.id === aina)).toMatchObject({ status: 'done', steps: [{ email: { body: 'Hi Aina' } }] })
    expect(runs.find(({ member }) => member.id === ben)).toMatchObject({
      status: 'done',
      steps: [{ status: 'skipped', reason: 'The member gets no marketing email.', email: null }],
    })
    await gym.wake('2026-12-20T02:00:00.000Z')
    expect(await gym.runs()).toHaveLength(2)
    await gym.wake('2027-12-20T01:00:00.000Z')
    expect((await gym.runs()).map(({ member }) => member.id).sort()).toEqual([aina, ben].sort())
  })

  it('sends wishes once a year, also when the birthday is corrected months later', async () => {
    const gym = await openGym('2026-01-05T04:00:00.000Z')
    const id = await gym.addMember('Aina')
    await gym.setMember(id, { birthday: '1995-01-10' })
    await gym.start(line(BIRTHDAY, WISHES))
    await gym.wake('2026-01-10T01:00:00.000Z')
    await gym.wake('2026-06-01T01:00:00.000Z')
    await gym.setMember(id, { birthday: '1995-07-10' })
    await gym.wake('2026-07-10T01:00:00.000Z')
    expect(await gym.runs()).toMatchObject([{ created_at: '2026-01-10T01:00:00.000Z' }])
    await gym.wake('2027-07-10T01:00:00.000Z')
    expect(await gym.runs()).toMatchObject([{ created_at: '2027-07-10T01:00:00.000Z' }])
  })

  it('uses 28 February in a year without a leap day', async () => {
    const gym = await openGym('2027-02-20T04:00:00.000Z')
    await gym.setMember(await gym.addMember('Aina'), { birthday: '1996-02-29' })
    await gym.start(line(BIRTHDAY, WISHES))
    await gym.wake('2027-02-28T01:00:00.000Z')
    expect(await gym.runs()).toHaveLength(1)
  })

  it('sends nothing for the time that passed before it was turned on, or for a missed day', async () => {
    const gym = await openGym('2026-12-20T04:00:00.000Z')
    await gym.setMember(await gym.addMember('Aina'), { birthday: '1995-12-20' })
    await gym.setMember(await gym.addMember('Ben'), { birthday: '1995-12-22' })
    await gym.start(line(BIRTHDAY, WISHES))
    await gym.wake('2026-12-20T05:00:00.000Z')
    await gym.wake('2026-12-23T05:00:00.000Z')
    expect(await gym.runs()).toEqual([])
  })

  it('starts 50 members at a time', async () => {
    const gym = await openGym()
    addMembers(gym, 60)
    gym.gym.exec("UPDATE members SET birthday = '1995-12-20' WHERE name LIKE 'Racer%'")
    await gym.start(line(BIRTHDAY, WISHES))
    gym.clock.now = new Date('2026-12-20T01:00:00.000Z')
    const { server } = gym.organization(CHAINSAW_ID)
    await server.alarm()
    expect(gym.count('automation_runs')).toBe(50)
    for (let n = 0; n < 4; n += 1) await server.alarm()
    expect(gym.count("automation_runs WHERE status = 'done'")).toBe(60)
  })

  it.each(['1995-02-30', '2026-12-20', '1899-12-31', 'soon', 5])('refuses %p as a birthday', async (birthday) => {
    const gym = await openGym()
    expect((await gym.setMember(MEMBER_ID, { birthday })).status).toBe(422)
  })
})

describe('a membership that ends', () => {
  const END = '2027-01-13T04:00:00.000Z'
  const openEnding = async (graph: Graph) => {
    const gym = await openGym()
    await sellMembership(gym)
    gym.gym.exec(`UPDATE membership_periods SET ends_at = '${END}'`)
    return { ...gym, ...(await gym.start(graph)) }
  }

  it('sends one reminder, also when the days change', async () => {
    const gym = await openEnding(line(ending(7), email('It ends on {end_date}')))
    await gym.wake('2027-01-06T00:59:00.000Z')
    expect(await gym.runs()).toEqual([])
    await gym.wake('2027-01-06T01:00:00.000Z')
    expect(emailsOf(await gym.runs())).toEqual(['It ends on 13 Jan 2027'])
    await gym.send('PUT', `${gym.path}/draft`, { revision: 4, name: 'Reminder', graph: line(ending(3), email('Again')) })
    await gym.send('POST', `${gym.path}/publish`, { revision: 5 })
    await gym.wake('2027-01-10T01:00:00.000Z')
    expect(emailsOf(await gym.runs())).toEqual(['It ends on 13 Jan 2027'])
  })

  it('emails nobody at once when a longer notice is published', async () => {
    const gym = await openEnding(line(ending(7), email('Soon')))
    await gym.send('PUT', `${gym.path}/draft`, { revision: 4, name: 'Reminder', graph: line(ending(60), email('Soon')) })
    await gym.send('POST', `${gym.path}/publish`, { revision: 5 })
    await gym.wake('2026-12-15T01:00:00.000Z')
    await gym.wake('2027-01-06T01:00:00.000Z')
    expect(await gym.runs()).toEqual([])
  })

  it('still reminds after a missed day, but not after the end', async () => {
    const gym = await openEnding(line(ending(7), email('Soon')))
    await gym.wake('2027-01-09T07:00:00.000Z')
    expect(await gym.runs()).toHaveLength(1)
    const late = await openEnding(line(ending(7), email('Soon')))
    await late.wake('2027-01-14T07:00:00.000Z')
    expect(await late.runs()).toEqual([])
  })

  it('starts nothing for a member who renewed, and sees a renewal during a wait', async () => {
    const renewed: Node = { id: 'renewed', kind: 'condition', settings: { check: 'membership_renewed' } }
    const graph: Graph = {
      nodes: [{ id: 'trigger', kind: 'trigger', settings: ending(7) }, wait(2), renewed, email('Renew')],
      edges: [{ from: 'trigger', to: 'wait2' }, { from: 'wait2', to: 'renewed' }, { from: 'renewed', to: 'renew', branch: 'no' }],
    }
    const renew = async (gym: Awaited<ReturnType<typeof openEnding>>) => {
      const { data: sale } = await gym.staff<Schemas['Sale']>('POST', `/staff/members/${MEMBER_ID}/renewals`, { location_id: LOCATION_ID })
      await gym.staff('POST', `/staff/sales/${sale.id}/payments`, { amount_minor: sale.total_minor, method: 'cash' })
      expect((await gym.staff('POST', `/staff/sales/${sale.id}/fulfill`, {})).status).toBe(201)
    }
    const early = await openEnding(graph)
    await renew(early)
    await early.wake('2027-01-06T01:00:00.000Z')
    expect(await early.runs()).toEqual([])
    const during = await openEnding(graph)
    await during.wake('2027-01-06T01:00:00.000Z')
    await renew(during)
    await during.wake('2027-01-08T01:00:00.000Z')
    expect(await during.runs()).toMatchObject([{ status: 'done', steps: [{ kind: 'wait' }, { answer: 'yes' }] }])
    const without = await openEnding(graph)
    await without.wake('2027-01-06T01:00:00.000Z')
    await without.wake('2027-01-08T01:00:00.000Z')
    expect(emailsOf(await without.runs())).toEqual(['Renew'])
  })

  it('counts only the chosen memberships and skips a revoked period', async () => {
    const gym = await openGym()
    await sellMembership(gym)
    gym.gym.exec(`UPDATE membership_periods SET ends_at = '${END}'`)
    const other = testId(700)
    gym.gym.exec(`CREATE TEMP TABLE copy AS SELECT * FROM products WHERE id IN (SELECT product_id FROM sale_line_items) LIMIT 1;
      UPDATE copy SET id = '${other}', name = 'Other'; INSERT INTO products SELECT * FROM copy`)
    await gym.start(line({ ...ending(7), product_ids: [other] } as Trigger, email('Other')))
    await gym.wake('2027-01-06T01:00:00.000Z')
    expect(await gym.runs()).toEqual([])
    const revoked = await openEnding(line(ending(7), email('Soon')))
    revoked.gym.exec("UPDATE membership_periods SET revoked_at = '2026-12-20'")
    await revoked.wake('2027-01-06T01:00:00.000Z')
    expect(await revoked.runs()).toEqual([])
  })
})

describe('a session that comes up', () => {
  const openBooking = async (graph: Graph) => {
    const gym = await openGym()
    const { entitlementId } = await sellMembership(gym)
    const booked = await gym.staff<{ id: string }>('POST', '/staff/bookings', { member_id: MEMBER_ID, occurrence_id: OCCURRENCE_ID, entitlement_id: entitlementId })
    expect(booked.status).toBe(201)
    gym.gym.exec(`UPDATE occurrences SET starts_at = '2026-12-20T10:00:00.000Z', ends_at = '2026-12-20T11:00:00.000Z' WHERE id = '${OCCURRENCE_ID}'`)
    await gym.start(graph)
    return { ...gym, bookingId: booked.data.id }
  }

  it('reminds the member once, with the session', async () => {
    const gym = await openBooking(line({ ...upcoming(1), program_ids: [PROGRAM_ID] } as Trigger, email('{program_name} on {session_date} at {session_time}')))
    await gym.wake('2026-12-19T01:00:00.000Z')
    await gym.wake('2026-12-20T01:00:00.000Z')
    const { name } = gym.gym.query('SELECT name FROM programs WHERE id = ?').get(PROGRAM_ID) as { name: string }
    expect(emailsOf(await gym.runs())).toEqual([`${name} on 20 Dec 2026 at 18:00`])
  })

  it('starts nothing for a cancelled booking or one that was made too late', async () => {
    const gym = await openBooking(line(upcoming(1), email('Tomorrow')))
    gym.gym.exec("UPDATE bookings SET cancelled_at = '2026-12-18'")
    await gym.wake('2026-12-19T01:00:00.000Z')
    gym.gym.exec("UPDATE bookings SET cancelled_at = NULL, confirmed_at = '2026-12-19T03:00:00.000Z'")
    await gym.wake('2026-12-20T01:00:00.000Z')
    expect(await gym.runs()).toEqual([])
  })
})

describe('an entry', () => {
  const openKit = async () => {
    const gym = await openGym()
    const { data: kit } = await gym.staff<Schemas['ObjectDefinition']>('POST', '/staff/objects', {
      name: 'Welcome kit',
      fields: [
        { label: 'Name', kind: 'text', required: true },
        { label: 'Member', kind: 'reference', reference_target: 'member' },
        { label: 'Asked on', kind: 'date' },
      ],
    })
    const [name, member, asked] = kit.fields.map(({ id }) => id)
    const adds = [{ field: name!, from: 'member_name' as const }, { field: member!, from: 'member' as const }, { field: asked!, value: 'today' }]
    await gym.start(line(JOINED, { id: 'entry', kind: 'add_entry', settings: { object_id: kit.id, adds } }, email('Your kit')))
    const entries = async () => (await gym.staff<Schemas['ObjectEntry'][]>('GET', `/staff/objects/${kit.id}/entries`)).data
    return { ...gym, kit, entries, keys: { name: name!, member: member!, asked: asked! } }
  }

  it('is added to a metaobject that staff made', async () => {
    const { addMember, wake, entries, keys, runs, count } = await openKit()
    const id = await addMember('Aina')
    await wake('2026-12-14T04:00:01.000Z')
    expect((await entries()).map(({ values }) => values)).toEqual([{ [keys.name]: 'Aina', [keys.member]: id, [keys.asked]: '2026-12-14' }])
    expect(await runs()).toMatchObject([{ status: 'done', steps: [{ kind: 'add_entry', status: 'done' }, { kind: 'send_email' }] }])
    expect(count("events WHERE type = 'entry.created' AND actor_type = 'automation'")).toBe(1)
  })

  it('that cannot be added ends the run with the reason', async () => {
    const { addMember, wake, kit, staff, runs } = await openKit()
    await staff('POST', `/staff/objects/${kit.id}/archive`)
    await addMember('Aina')
    await wake('2026-12-14T04:00:01.000Z')
    expect(await runs()).toMatchObject([{ status: 'failed', error: 'The metaobject is not there any more.', steps: [{ kind: 'add_entry', status: 'failed' }] }])
  })
})
