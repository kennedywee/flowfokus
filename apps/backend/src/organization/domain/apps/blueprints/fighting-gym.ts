import type { StoredManifest } from '../../../db/schema.ts'
import { field } from './field.ts'
import { GRADING_BOARD } from './views/boards.ts'
import { visits } from './views/visits.ts'
import { frontDesk } from './views/front-desk.ts'

const NOTE = `(member, program, today) => {
  if (program.sparring && !(member.medical_until >= today)) return { text: "No valid medical", tone: "critical" }
  return { text: (member.belt ?? "White") + " belt", tone: "neutral" }
}`

const BELTS = ['White', 'Blue', 'Purple', 'Brown', 'Black']
const WEIGHTS = ['Flyweight', 'Bantamweight', 'Featherweight', 'Lightweight', 'Welterweight', 'Middleweight', 'Light heavyweight', 'Heavyweight']

const CODE = `const BELTS = ${JSON.stringify(BELTS)}

export default {
  may_train({ member, program, session }) {
    const lowest = program.values.lowest_belt
    if (lowest && BELTS.indexOf(member.values.belt ?? 'White') < BELTS.indexOf(lowest)) {
      return { refuse: program.name + ' is for ' + lowest + ' belts and above.' }
    }
    const { medical_until } = member.values
    if (program.values.sparring && !(medical_until >= session.date)) {
      return { refuse: 'Sparring needs a medical check that is valid on the day.' }
    }
    return { allow: true }
  },
  roster({ entries, today }) {
    const active = entries.filter(({ values }) => values.membership === 'Active')
    const expired = active.filter(({ values }) => !(values.medical_until >= today)).length
    const groups = [...BELTS].reverse().flatMap((belt) => {
      const members = active.filter(({ values }) => (values.belt ?? 'White') === belt)
      if (members.length === 0) return []
      const items = members.slice(0, 100).map(({ id, name, values }) => ({
        title: name,
        text: values.medical_until >= today ? values.weight_class ?? 'Medical valid' : 'No valid medical',
        tone: values.medical_until >= today ? 'neutral' : 'warning',
        entry: id,
      }))
      return [{ kind: 'group', title: belt + ' (' + members.length + ')', items: [{ kind: 'grid', columns: 4, items }] }]
    })
    const items = [{ label: 'Active fighters', value: active.length }, { label: 'No valid medical', value: expired }]
    return [{ kind: 'stats', items }, ...groups]
  },
}
`

export const FIGHTING_GYM: StoredManifest = {
  schema_version: 1,
  name: 'Fighting gym',
  icon: 'activity',
  record_fields: {
    member: [
      field('belt', 'Belt', 'choice', { options: BELTS }),
      field('weight_class', 'Weight class', 'choice', { options: WEIGHTS }),
      field('medical_until', 'Medical valid until', 'date'),
    ],
    program: [
      field('lowest_belt', 'Lowest belt', 'choice', { options: BELTS }),
      field('sparring', 'Sparring', 'checkbox'),
    ],
  },
  objects: [
    {
      type: 'grading',
      name: 'Grading',
      fields: [
        field('name', 'Grading', 'text', { required: true }),
        field('member', 'Fighter', 'reference', { required: true, reference_target: 'member' }),
        field('new_belt', 'New belt', 'choice', { required: true, options: BELTS }),
        field('result', 'Result', 'choice', { required: true, options: ['Planned', 'Passed', 'Not passed'] }),
        field('graded_on', 'Graded on', 'date'),
        field('notes', 'Notes', 'long_text'),
      ],
      actions: [
        {
          id: 'pass',
          label: 'Pass',
          when: { field: 'result', value: 'Planned' },
          asks: [],
          sets: [
            { field: 'result', value: 'Passed' },
            { field: 'graded_on', value: 'today' },
          ],
          updates: [{ record: 'member', field: 'belt', from: 'new_belt' }],
        },
        {
          id: 'not_pass',
          label: 'Do not pass',
          when: { field: 'result', value: 'Planned' },
          asks: ['notes'],
          sets: [
            { field: 'result', value: 'Not passed' },
            { field: 'graded_on', value: 'today' },
          ],
        },
      ],
    },
    {
      type: 'bout',
      name: 'Bout',
      fields: [
        field('event', 'Event', 'text', { required: true }),
        field('member', 'Fighter', 'reference', { required: true, reference_target: 'member' }),
        field('opponent', 'Opponent', 'text'),
        field('fought_on', 'Date', 'date', { required: true }),
        field('result', 'Result', 'choice', { required: true, options: ['Planned', 'Won', 'Lost', 'Draw'] }),
      ],
      actions: [
        { id: 'record_result', label: 'Record result', when: { field: 'result', value: 'Planned' }, asks: ['result'], sets: [] },
      ],
    },
  ],
  pages: [
    {
      slug: 'front_desk',
      title: 'Front desk',
      blocks: [
        {
          kind: 'view',
          title: 'Front desk',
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
      slug: 'fighters',
      title: 'Fighters by belt',
      blocks: [{ kind: 'screen', title: 'Fighters by belt', object_type: '$members', draw: 'roster' }],
    },
    {
      slug: 'gradings',
      title: 'Gradings',
      blocks: [{ kind: 'view', title: 'Gradings', object_type: 'grading', view: 'grading_board' }],
    },
    {
      slug: 'bouts',
      title: 'Bouts',
      blocks: [
        { kind: 'metric', title: 'Won', object_type: 'bout', filter: { field: 'result', value: 'Won' } },
        { kind: 'metric', title: 'Lost', object_type: 'bout', filter: { field: 'result', value: 'Lost' } },
        { kind: 'table', title: 'Bouts', object_type: 'bout', columns: ['event', 'member', 'opponent', 'fought_on', 'result'] },
      ],
    },
  ],
  member_panels: [
    { title: 'Training', object_type: '$bookings', reference_field: 'member', columns: ['name', 'date', 'time', 'status'], view: 'visits' },
    { title: 'Gradings', object_type: 'grading', reference_field: 'member', columns: ['name', 'new_belt', 'result', 'graded_on'] },
    { title: 'Bouts', object_type: 'bout', reference_field: 'member', columns: ['event', 'opponent', 'fought_on', 'result'] },
  ],
  decisions: [{ id: 'may_train', label: 'Belt and medical check', asked: 'booking', reads: [] }],
  sidebar: {
    groups: [
      { items: [{ app_page: 'front_desk' }, { page: 'calendar', label: 'Timetable' }, { page: 'members', label: 'Fighters' }, { app_page: 'fighters' }] },
      { label: 'Progress', items: [{ app_page: 'gradings' }, { app_page: 'bouts' }] },
      {
        label: 'Business',
        items: [{ page: 'programs', label: 'Classes' }, { page: 'products', label: 'Memberships' }, { page: 'sales' }, { page: 'forms', label: 'Waivers' }],
      },
    ],
  },
  code: CODE,
  views: [
    { id: 'front_desk', source: frontDesk(NOTE) },
    { id: 'grading_board', source: GRADING_BOARD },
    { id: 'visits', source: visits({ one: 'session', many: 'sessions' }) },
  ],
}
