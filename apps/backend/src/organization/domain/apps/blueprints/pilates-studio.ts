import type { StoredManifest } from '../../../db/schema.ts'
import { field } from './field.ts'

const LEVELS = ['Beginner', 'Intermediate', 'Advanced']

const CODE = `const LEVELS = ${JSON.stringify(LEVELS)}

export default {
  may_join({ member, program }) {
    const { level } = program.values
    if (level && LEVELS.indexOf(member.values.level ?? 'Beginner') < LEVELS.indexOf(level)) {
      return { refuse: program.name + ' is for ' + level.toLowerCase() + ' level and above.' }
    }
    return { allow: true }
  },
  day_plan({ entries, records, today }) {
    const clients = new Map(records.clients.map((client) => [client.id, client.values]))
    const classes = entries.filter(({ values }) => values.date === today).slice(0, 20)
    if (classes.length === 0) return [{ kind: 'text', text: 'No classes today.' }]
    return classes.map(({ id, values }) => {
      const people = records.bookings.filter((booking) => booking.values.session === id)
      const items = people.slice(0, 25).map(({ name, values: { member } }) => {
        if (member && !clients.has(member)) return { title: name, text: 'Notes not loaded', tone: 'warning' }
        const { level = 'Beginner', care } = clients.get(member) ?? {}
        return { title: name, text: (care ? level + ' · ' + care : level).slice(0, 200), tone: care ? 'warning' : 'neutral' }
      })
      const summary = { title: 'Open class', text: values.booked + ' of ' + values.capacity + ' booked', entry: id }
      return { kind: 'group', title: (values.time + ' ' + values.name).slice(0, 100), items: [{ kind: 'list', items: [summary, ...items] }] }
    })
  },
}
`

export const PILATES: StoredManifest = {
  schema_version: 1,
  name: 'Pilates studio',
  icon: 'activity',
  record_fields: {
    member: [field('level', 'Level', 'choice', { options: LEVELS }), field('care', 'Care notes', 'long_text')],
    program: [field('level', 'Lowest level', 'choice', { options: LEVELS })],
  },
  objects: [
    {
      type: 'assessment',
      name: 'Assessment',
      fields: [
        field('title', 'Title', 'text', { required: true }),
        field('member', 'Client', 'reference', { required: true, reference_target: 'member' }),
        field('new_level', 'New level', 'choice', { required: true, options: LEVELS }),
        field('status', 'Status', 'choice', { required: true, options: ['Planned', 'Done'] }),
        field('assessed_on', 'Date', 'date'),
        field('notes', 'Notes', 'long_text'),
      ],
      actions: [
        {
          id: 'finish',
          label: 'Finish',
          when: { field: 'status', value: 'Planned' },
          asks: ['new_level'],
          sets: [
            { field: 'status', value: 'Done' },
            { field: 'assessed_on', value: 'today' },
          ],
          updates: [{ record: 'member', field: 'level', from: 'new_level' }],
        },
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
          title: 'Classes today',
          object_type: '$sessions',
          reads: [
            { as: 'bookings', object_type: '$bookings' },
            { as: 'clients', object_type: '$members' },
          ],
          draw: 'day_plan',
        },
      ],
    },
    {
      slug: 'assessments',
      title: 'Assessments',
      blocks: [{ kind: 'table', title: 'Assessments', object_type: 'assessment', columns: ['title', 'member', 'new_level', 'status', 'assessed_on'] }],
    },
  ],
  member_panels: [
    { title: 'Assessments', object_type: 'assessment', reference_field: 'member', columns: ['title', 'new_level', 'status', 'assessed_on'] },
  ],
  decisions: [{ id: 'may_join', label: 'Level check', asked: 'booking', reads: [] }],
  sidebar: {
    groups: [
      { items: [{ app_page: 'today' }, { page: 'calendar', label: 'Timetable' }, { page: 'members', label: 'Clients' }, { app_page: 'assessments' }] },
      {
        label: 'Business',
        items: [{ page: 'programs', label: 'Classes' }, { page: 'products', label: 'Passes and memberships' }, { page: 'sales' }, { page: 'forms' }],
      },
    ],
  },
  code: CODE,
}
