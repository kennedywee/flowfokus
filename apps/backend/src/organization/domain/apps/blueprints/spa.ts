import type { StoredManifest } from '../../../db/schema.ts'
import { field } from './field.ts'

const CODE = `export default {
  may_book({ member, program, session }) {
    if (!program.values.needs_health_check) return { allow: true }
    const { health_checked_on } = member.values
    if (!health_checked_on) return { refuse: program.name + ' needs a health form first.' }
    const valid = new Date(health_checked_on + 'T00:00:00Z')
    valid.setUTCFullYear(valid.getUTCFullYear() + 1)
    if (session.date > valid.toISOString().slice(0, 10)) {
      return { refuse: 'The health form is more than a year old. Ask for a new one.' }
    }
    return { allow: true }
  },
  day_list({ entries, records, today }) {
    const clients = new Map(records.clients.map((client) => [client.id, client.values]))
    const appointments = entries.filter(({ values }) => values.date === today)
    if (appointments.length === 0) return [{ kind: 'text', text: 'No appointments today.' }]
    const items = appointments.map(({ id, name, values, names }) => {
      const title = (values.time + ' ' + name).slice(0, 100)
      if (values.member && !clients.has(values.member)) return { title, text: 'Notes not loaded', tone: 'warning', entry: id }
      const { pressure, avoid } = clients.get(values.member) ?? {}
      const notes = [names.program, pressure && pressure + ' pressure', avoid && 'Avoid: ' + avoid].filter(Boolean).join(' · ')
      return { title, text: notes.slice(0, 200) || 'No notes', tone: avoid ? 'warning' : 'neutral', entry: id }
    })
    const here = appointments.filter(({ values }) => values.status === 'Here').length
    return [
      { kind: 'stats', items: [{ label: 'Appointments', value: appointments.length }, { label: 'Here', value: here }] },
      { kind: 'list', items },
    ]
  },
  room_plan({ entries, records, today }) {
    const treatments = new Map(records.treatments.map((treatment) => [treatment.id, treatment.values]))
    const columns = new Map(records.rooms.filter(({ values }) => values.status !== 'Closed').map(({ name }) => [name, []]))
    const sessions = entries.filter(({ values }) => values.date === today)
    if (sessions.length === 0) return [{ kind: 'text', text: 'No treatments today.' }]
    for (const { id, name, values } of sessions) {
      const room = (treatments.get(values.program)?.room ?? 'No room').slice(0, 100)
      const clients = records.bookings.filter((booking) => booking.values.session === id).map((booking) => booking.name)
      const text = clients.join(', ').slice(0, 200) || (values.booked > 0 ? 'Booked' : 'Free')
      const end = values.ends > values.time ? values.ends : '24:00'
      columns.set(room, [...(columns.get(room) ?? []), { title: name, text, start: values.time, end, entry: id }])
    }
    return [{ kind: 'timeline', from: '09:00', to: '18:00', columns: [...columns].map(([title, items]) => ({ title, items })) }]
  },
}
`

export const SPA: StoredManifest = {
  schema_version: 1,
  name: 'Spa',
  icon: 'people',
  record_fields: {
    member: [
      field('pressure', 'Pressure', 'choice', { options: ['Light', 'Medium', 'Firm'] }),
      field('avoid', 'Avoid', 'long_text'),
      field('health_checked_on', 'Health form checked on', 'date'),
    ],
    program: [field('needs_health_check', 'Needs a health form', 'checkbox'), field('room', 'Room', 'text')],
  },
  objects: [
    {
      type: 'room',
      name: 'Room',
      fields: [
        field('name', 'Name', 'text', { required: true }),
        field('status', 'Status', 'choice', { required: true, options: ['Ready', 'In use', 'Needs cleaning', 'Closed'] }),
        field('cleaned_on', 'Last cleaned', 'date'),
      ],
      rules: [{ kind: 'unique', field: 'name' }],
      actions: [
        { id: 'start', label: 'Start', when: { field: 'status', value: 'Ready' }, asks: [], sets: [{ field: 'status', value: 'In use' }] },
        { id: 'finish', label: 'Finish', when: { field: 'status', value: 'In use' }, asks: [], sets: [{ field: 'status', value: 'Needs cleaning' }] },
        {
          id: 'clean',
          label: 'Mark as clean',
          when: { field: 'status', value: 'Needs cleaning' },
          asks: [],
          sets: [
            { field: 'status', value: 'Ready' },
            { field: 'cleaned_on', value: 'today' },
          ],
        },
      ],
    },
    {
      type: 'treatment_note',
      name: 'Treatment note',
      fields: [
        field('title', 'Title', 'text', { required: true }),
        field('member', 'Client', 'reference', { required: true, reference_target: 'member' }),
        field('program', 'Treatment', 'reference', { reference_target: 'program' }),
        field('treated_on', 'Date', 'date', { required: true }),
        field('notes', 'Notes', 'long_text'),
      ],
    },
  ],
  pages: [
    {
      slug: 'today',
      title: 'Today',
      blocks: [
        {
          kind: 'screen',
          title: 'Appointments today',
          object_type: '$bookings',
          reads: [{ as: 'clients', object_type: '$members' }],
          draw: 'day_list',
        },
        {
          kind: 'screen',
          title: 'Rooms today',
          object_type: '$sessions',
          reads: [
            { as: 'rooms', object_type: 'room' },
            { as: 'treatments', object_type: '$programs' },
            { as: 'bookings', object_type: '$bookings' },
          ],
          draw: 'room_plan',
        },
      ],
    },
    {
      slug: 'rooms',
      title: 'Rooms',
      blocks: [
        { kind: 'metric', title: 'Ready', object_type: 'room', filter: { field: 'status', value: 'Ready' } },
        { kind: 'metric', title: 'Needs cleaning', object_type: 'room', filter: { field: 'status', value: 'Needs cleaning' } },
        { kind: 'table', title: 'Rooms', object_type: 'room', columns: ['name', 'status', 'cleaned_on'] },
      ],
    },
    {
      slug: 'treatment_notes',
      title: 'Treatment notes',
      blocks: [{ kind: 'table', title: 'Treatment notes', object_type: 'treatment_note', columns: ['title', 'member', 'program', 'treated_on'] }],
    },
  ],
  member_panels: [
    { title: 'Treatment notes', object_type: 'treatment_note', reference_field: 'member', columns: ['title', 'program', 'treated_on'] },
  ],
  decisions: [{ id: 'may_book', label: 'Health form check', asked: 'booking', reads: [] }],
  sidebar: {
    groups: [
      { items: [{ app_page: 'today' }, { page: 'calendar', label: 'Appointments' }, { page: 'members', label: 'Clients' }] },
      { label: 'Care', items: [{ app_page: 'rooms' }, { app_page: 'treatment_notes' }, { page: 'forms', label: 'Health forms' }] },
      {
        label: 'Business',
        items: [{ page: 'programs', label: 'Treatments' }, { page: 'products', label: 'Packages' }, { page: 'sales' }],
      },
    ],
  },
  code: CODE,
}
