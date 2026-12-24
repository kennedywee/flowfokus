import type { StoredManifest } from '../../../db/schema.ts'
import { field } from './field.ts'
import { frontDesk } from './views/front-desk.ts'
import { visits } from './views/visits.ts'

const NOTE = `(member) => (member.care ? { text: member.care, tone: "warning" } : { text: member.level ?? "Beginner", tone: "neutral" })`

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
          kind: 'view',
          title: 'Today',
          object_type: '$sessions',
          reads: [
            { as: 'bookings', object_type: '$bookings' },
            { as: 'members', object_type: '$members' },
            { as: 'programs', object_type: '$programs' },
          ],
          view: 'front_desk',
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
    { title: 'Classes', object_type: '$bookings', reference_field: 'member', columns: ['name', 'date', 'time', 'status'], view: 'visits' },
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
  views: [{ id: 'front_desk', source: frontDesk(NOTE) }, { id: 'visits', source: visits({ one: 'class', many: 'classes' }) }],
}
