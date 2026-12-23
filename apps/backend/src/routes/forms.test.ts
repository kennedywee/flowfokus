import { afterEach, describe, expect, it } from 'bun:test'
import type { Permission, Schemas } from '@flowfokus/api'
import type { Caller } from '../organization/caller.ts'
import {
  addMembers,
  closeGyms,
  createGym,
  type Gym,
  MEMBER_ID,
  OCCURRENCE_ID,
  PROGRAM_ID,
  sellMembership,
  TICKET_PRICE_ID,
} from '../test/gym.ts'
import { CHAINSAW_ID } from '../test/platform.ts'

afterEach(closeGyms)

type Form = Schemas['Form']

const WAIVER = {
  name: 'Waiver',
  body: 'I train at my own risk.',
  asked: 'once',
  fields: [
    { label: 'I agree', kind: 'checkbox', required: true },
    { label: 'Emergency contact', kind: 'text', required: true },
  ],
}

async function addForm({ staff }: Gym, input: object = WAIVER): Promise<Form> {
  const created = await staff<Form>('POST', '/staff/forms', input)
  expect(created).toMatchObject({ status: 201 })
  return created.data
}

const signed = (form: Form) => ({
  form_id: form.id,
  version: form.version,
  values: { [form.fields[0]!.id]: true, [form.fields[1]!.id]: ' Farid 012-345 ' },
})

const checkOut = (gym: Gym, n: number, answers?: unknown) =>
  gym.member(n)<Schemas['Checkout']>('POST', '/member/checkouts', {
    price_id: TICKET_PRICE_ID,
    occurrence_id: OCCURRENCE_ID,
    answers,
  })

const options = async (gym: Gym, n: number) =>
  (await gym.member(n)<Schemas['MemberBookingOptions']>('GET', `/member/occurrences/${OCCURRENCE_ID}`)).data

describe('forms a business defines', () => {
  it('creates, changes, and archives a form', async () => {
    const gym = await createGym()
    const form = await addForm(gym)
    expect(form.fields.map(({ label, options: choices }) => [label, choices])).toEqual([
      ['I agree', []],
      ['Emergency contact', []],
    ])
    const changed = await gym.staff<Form>('PATCH', `/staff/forms/${form.id}`, {
      program_ids: [PROGRAM_ID],
      fields: [
        { ...form.fields[1], label: 'Who to call' },
        { label: 'Level', kind: 'choice', options: ['New', 'Regular'] },
      ],
    })
    expect(changed.data).toMatchObject({ name: 'Waiver', program_ids: [PROGRAM_ID] })
    expect(changed.data.fields[0]).toMatchObject({ id: form.fields[1]!.id, label: 'Who to call' })
    expect((await gym.staff<Form>('POST', `/staff/forms/${form.id}/archive`)).data.archived_at).not.toBeNull()
    expect((await gym.staff<Form[]>('GET', '/staff/forms')).data).toEqual([])
    expect((await gym.staff('PATCH', `/staff/forms/${form.id}`, { name: 'Again' })).status).toBe(404)
  })

  it.each([
    [{ ...WAIVER, name: ' ' }],
    [{ ...WAIVER, fields: [] }],
    [{ ...WAIVER, asked: 'sometimes' }],
    [{ ...WAIVER, program_ids: [CHAINSAW_ID] }],
    [{ ...WAIVER, fields: [{ label: 'Level', kind: 'choice', options: [] }] }],
    [{ ...WAIVER, fields: [{ label: 'Level', kind: 'formula' }] }],
    [{ ...WAIVER, fields: [{ id: 'made-up', label: 'Level', kind: 'text' }] }],
  ])('refuses the form %j', async (input) => {
    const gym = await createGym()
    expect(await gym.staff('POST', '/staff/forms', input)).toMatchObject({ status: 422, code: 'validation_failed' })
    expect(gym.count('object_definitions')).toBe(0)
  })

  it('keeps the kind of a field that already has answers', async () => {
    const gym = await createGym()
    const form = await addForm(gym)
    const fields = [{ ...form.fields[1], kind: 'number' }]
    expect((await gym.staff('PATCH', `/staff/forms/${form.id}`, { fields })).status).toBe(422)
  })

  it('hides forms while the feature is off', async () => {
    const gym = await createGym()
    addMembers(gym, 1)
    await addForm(gym)
    gym.directory.exec("UPDATE features SET state = 'off' WHERE key = 'forms'")
    expect((await gym.staff('GET', '/staff/forms')).status).toBe(404)
    expect((await options(gym, 0)).forms).toEqual([])
    expect((await checkOut(gym, 0)).status).toBe(201)
  })
})

describe('forms at booking', () => {
  it('holds no spot until the form is complete', async () => {
    const gym = await createGym()
    addMembers(gym, 1)
    const form = await addForm(gym)
    expect((await options(gym, 0)).forms).toEqual([form])
    const refused = await checkOut(gym, 0)
    expect(refused).toMatchObject({ status: 422, code: 'answers_invalid' })
    for (const table of ['checkouts', 'bookings', 'object_records', 'scheduled_jobs']) expect(gym.count(table)).toBe(0)

    expect((await checkOut(gym, 0, [signed(form)])).status).toBe(201)
    expect(gym.count('bookings')).toBe(1)
    expect((await options(gym, 0)).forms).toEqual([])
  })

  it('refuses answers to text the member did not see', async () => {
    const gym = await createGym()
    const [member] = addMembers(gym, 1)
    const read = await addForm(gym)
    const { data: current } = await gym.staff<Form>('PATCH', `/staff/forms/${read.id}`, { body: 'Other terms' })
    const refused = await checkOut(gym, 0, [signed(read)])
    expect(refused).toMatchObject({ status: 422, code: 'answers_invalid' })
    const recorded = await gym.staff('POST', `/staff/members/${member!.id}/form_records`, signed(read))
    expect(recorded).toMatchObject({ status: 422, code: 'answers_invalid' })
    for (const table of ['checkouts', 'object_records']) expect(gym.count(table)).toBe(0)
    expect((await checkOut(gym, 0, [signed(current)])).status).toBe(201)
  })

  it('does not record a form the member was never shown', async () => {
    const gym = await createGym()
    addMembers(gym, 1)
    await addForm(gym, { ...WAIVER, fields: [{ label: 'Note', kind: 'text' }] })
    expect((await checkOut(gym, 0)).code).toBe('answers_invalid')
    expect(gym.count('object_records')).toBe(0)
  })

  it('shows staff what the member answered, even after the form changes', async () => {
    const gym = await createGym()
    const [member] = addMembers(gym, 1)
    const form = await addForm(gym)
    await checkOut(gym, 0, [signed(form)])
    await gym.staff('PATCH', `/staff/forms/${form.id}`, { name: 'New waiver', body: 'Other terms' })
    const records = await gym.staff<Schemas['FormRecord'][]>('GET', `/staff/members/${member!.id}/form_records`)
    expect(records.data).toMatchObject([
      {
        name: 'Waiver',
        body: 'I train at my own risk.',
        fields: form.fields,
        values: { [form.fields[0]!.id]: true, [form.fields[1]!.id]: 'Farid 012-345' },
        recorded_by: null,
        session: { occurrence_id: OCCURRENCE_ID, program_name: 'Morning Muay Thai' },
      },
    ])
  })

  it('asks again at every booking when the form says so', async () => {
    const gym = await createGym()
    addMembers(gym, 1)
    const form = await addForm(gym, { ...WAIVER, asked: 'every_booking' })
    const { data: checkout } = await checkOut(gym, 0, [signed(form)])
    await gym.member(0)('POST', `/member/checkouts/${checkout.id}/cancel`)
    expect((await options(gym, 0)).forms).toHaveLength(1)
    expect((await checkOut(gym, 0)).code).toBe('answers_invalid')
  })

  it('asks when a member books with a membership, and not for other programs', async () => {
    const gym = await createGym()
    const [member] = addMembers(gym, 1)
    const { entitlementId } = await sellMembership(gym, member!.id)
    const other = await gym.staff<Schemas['ProgramDetail']>('POST', '/staff/programs', {
      name: 'Yoga',
      kind: 'group_class',
      location_id: '00000000-0000-4000-8000-000000000003',
      capacity: 5,
      duration_minutes: 60,
    })
    const form = await addForm(gym, { ...WAIVER, program_ids: [other.data.id] })
    const book = (answers?: unknown) =>
      gym.member(0)('POST', '/member/bookings', {
        occurrence_id: OCCURRENCE_ID,
        entitlement_id: entitlementId,
        answers,
      })
    expect((await options(gym, 0)).forms).toEqual([])
    await gym.staff('PATCH', `/staff/forms/${form.id}`, { program_ids: [PROGRAM_ID] })
    expect((await book()).code).toBe('answers_invalid')
    expect(gym.count('entitlement_usages')).toBe(0)
    expect((await book([signed(form)])).status).toBe(201)
    expect((await book()).status).toBe(200)
    expect(gym.count('object_records')).toBe(1)
  })

  it('counts a form that staff recorded at the desk', async () => {
    const gym = await createGym()
    const [member] = addMembers(gym, 1)
    const form = await addForm(gym)
    const path = `/staff/members/${member!.id}/form_records`
    expect((await gym.staff('POST', path, { ...signed(form), values: {} })).code).toBe('answers_invalid')
    const recorded = await gym.staff<Schemas['FormRecord']>('POST', path, signed(form))
    expect(recorded).toMatchObject({ status: 201, data: { session: null, recorded_by: expect.any(String) } })
    expect((await checkOut(gym, 0)).status).toBe(201)
  })

  it('checks every kind of answer', async () => {
    const gym = await createGym()
    const kinds = ['text', 'long_text', 'number', 'date', 'choice', 'choices', 'checkbox'] as const
    const form = await addForm(gym, {
      name: 'Intake',
      fields: kinds.map((kind) => ({ label: kind, kind, options: ['A', 'B'] })),
    })
    const values = (list: unknown[]) =>
      Object.fromEntries(form.fields.map(({ id }, i) => [id, list[i]])) as Schemas['FormValues']
    const send = async (list: unknown[]) => {
      const { app, env } = gym
      const response = await app.request(
        `/staff/members/${MEMBER_ID}/form_records`,
        {
          method: 'POST',
          headers: { ...gym.staffHeaders },
          body: JSON.stringify({ form_id: form.id, version: form.version, values: values(list) }),
        },
        env,
      )
      return (await response.json()) as { data?: Schemas['FormRecord']; error?: { details: Record<string, string[]> } }
    }
    const good = ['Hi', 'There', 7.5, '2026-02-28', 'A', ['B', 'A'], false]
    expect((await send(good)).data?.values).toEqual(values(['Hi', 'There', 7.5, '2026-02-28', 'A', ['A', 'B'], false]))
    const bad = await send(['x'.repeat(501), 5, '7', '2026-02-30', 'C', ['A', 'C'], 'yes'])
    expect(Object.keys(bad.error!.details).sort()).toEqual(form.fields.map(({ id }) => id).sort())
    expect((await send([])).data?.values).toEqual({})
  })
})

describe('forms in the staff screens', () => {
  const INTAKE = {
    name: 'Intake',
    on_new_member: true,
    fields: [
      { label: 'Injuries', kind: 'text', highlight: true },
      { label: 'Emergency contact', kind: 'text', required: true },
    ],
  }
  const answers = (form: Form, injuries: string) => ({
    form_id: form.id,
    version: form.version,
    values: { [form.fields[0]!.id]: injuries, [form.fields[1]!.id]: 'Mei' },
  })

  it('adds a member together with the answers, or not at all', async () => {
    const gym = await createGym()
    const form = await addForm(gym, INTAKE)
    const before = gym.count('members')
    const person = { name: 'Siti', email: 'siti@example.test' }
    const refused = await gym.staff('POST', '/staff/members', person)
    expect(refused).toMatchObject({ status: 422, code: 'answers_invalid' })
    expect(gym.count('members')).toBe(before)

    const added = await gym.staff<Schemas['Member']>('POST', '/staff/members', { ...person, answers: [answers(form, 'Knee')] })
    expect(added.status).toBe(201)
    const { data } = await gym.staff<Schemas['MemberDetail']>('GET', `/staff/members/${added.data.id}`)
    expect(data.highlights).toMatchObject([{ form_name: 'Intake', label: 'Injuries', value: 'Knee' }])
  })

  it('shows the latest highlighted answer and the missing forms on the roster', async () => {
    const gym = await createGym()
    const [member] = addMembers(gym, 1)
    const { entitlementId } = await sellMembership(gym, member!.id)
    await gym.member(0)('POST', '/member/bookings', { occurrence_id: OCCURRENCE_ID, entitlement_id: entitlementId })
    const roster = async () =>
      (await gym.staff<Schemas['Roster']>('GET', `/staff/occurrences/${OCCURRENCE_ID}`)).data.bookings[0]!
    expect(await roster()).not.toHaveProperty('missing_forms')

    const form = await addForm(gym, { ...INTAKE, asked: 'once' })
    expect(await roster()).toMatchObject({ highlights: [], missing_forms: ['Intake'] })
    for (const injuries of ['Knee', 'Shoulder']) {
      await gym.staff('POST', `/staff/members/${member!.id}/form_records`, answers(form, injuries))
      gym.clock.now = new Date(gym.clock.now.getTime() + 60_000)
    }
    expect(await roster()).toMatchObject({ highlights: [{ value: 'Shoulder' }], missing_forms: [] })
  })

  it('names a form for every booking until that booking has it, also after a change to the roster', async () => {
    const gym = await createGym()
    const members = addMembers(gym, 2)
    const form = await addForm(gym, { ...INTAKE, asked: 'every_booking' })
    const book = async (n: number) => {
      const { entitlementId } = await sellMembership(gym, members[n]!.id)
      return { occurrence_id: OCCURRENCE_ID, entitlement_id: entitlementId, member_id: members[n]!.id }
    }
    await gym.member(0)('POST', '/member/bookings', { ...(await book(0)), answers: [answers(form, 'Knee')] })
    const desk = await gym.staff<Schemas['Roster']>('POST', '/staff/bookings', await book(1))
    const missing = ({ data }: { data: Schemas['Roster'] }) =>
      Object.fromEntries(data.bookings.map(({ member, missing_forms }) => [member!.id, missing_forms]))
    const expected = { [members[0]!.id]: [], [members[1]!.id]: ['Intake'] }
    expect(missing(desk)).toEqual(expected)

    await gym.staff('POST', `/staff/members/${members[1]!.id}/form_records`, answers(form, 'None'))
    const { id } = desk.data.bookings.find(({ member }) => member!.id === members[1]!.id)!
    expect(missing(await gym.staff<Schemas['Roster']>('POST', `/staff/bookings/${id}/cancel`, { reason: 'Sick' }))).toEqual(expected)
    const closed = await gym.staff<Schemas['Roster']>('POST', `/staff/occurrences/${OCCURRENCE_ID}/cancel`, { reason: 'Rain' })
    expect(missing(closed)).toEqual(expected)
  })

  it('shows no answers to staff who cannot read members', async () => {
    const gym = await createGym()
    const [member] = addMembers(gym, 1)
    const form = await addForm(gym, { ...INTAKE, asked: 'once' })
    const { entitlementId } = await sellMembership(gym, member!.id)
    await gym.member(0)('POST', '/member/bookings', {
      occurrence_id: OCCURRENCE_ID,
      entitlement_id: entitlementId,
      answers: [answers(form, 'Knee')],
    })
    const open = async (permissions: Permission[]) => {
      const caller = { area: 'staff', organization: { id: CHAINSAW_ID }, user: {}, permissions, demo: false }
      const request = new Request(`https://gym.test/staff/occurrences/${OCCURRENCE_ID}`)
      const response = await gym.organization(CHAINSAW_ID).server.handle(request, caller as unknown as Caller)
      return JSON.stringify(await response.json())
    }
    expect(await open(['programs:read', 'members:read'])).toContain('Knee')
    const limited = await open(['programs:read'])
    expect(limited).toContain(member!.id)
    expect(limited).not.toContain('Knee')
    expect(limited).not.toContain('missing_forms')
  })

  it('keeps the version when only the highlight changes', async () => {
    const gym = await createGym()
    const form = await addForm(gym, INTAKE)
    const fields = form.fields.map((field) => ({ ...field, highlight: false }))
    const changed = await gym.staff<Form>('PATCH', `/staff/forms/${form.id}`, { fields })
    expect(changed.data.version).toBe(form.version)
  })

  it('reads a member with more records than one query can name', async () => {
    const gym = await createGym()
    const form = await addForm(gym, INTAKE)
    const path = `/staff/members/${MEMBER_ID}/form_records`
    for (let n = 0; n < 101; n += 1) await gym.staff('POST', path, answers(form, `Note ${n}`))
    expect((await gym.staff<Schemas['FormRecord'][]>('GET', path)).data).toHaveLength(100)
  })
})
