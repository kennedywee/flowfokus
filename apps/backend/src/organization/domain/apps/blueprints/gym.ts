import type { StoredManifest } from '../../../db/schema.ts'
import { field } from './field.ts'
import { frontDesk } from './views/front-desk.ts'
import { visits } from './views/visits.ts'

const NOTE = `(member, program) => {
  if (program.needs_induction && !member.induction_on) return { text: "Needs an induction", tone: "warning" }
  if (member.membership === "Ended") return { text: "Membership ended", tone: "critical" }
  return member.goal ? { text: member.goal, tone: "neutral" } : null
}`

const CODE = `export default {
  may_train({ member, program }) {
    if (program.values.needs_induction && !member.values.induction_on) {
      return { refuse: 'This member needs an induction before ' + program.name + '.' }
    }
    return { allow: true }
  },
  renewals({ entries, today }) {
    const limit = new Date(today + 'T00:00:00Z')
    limit.setUTCDate(limit.getUTCDate() + 30)
    const last = limit.toISOString().slice(0, 10)
    const active = entries.filter(({ values }) => values.membership === 'Active')
    const ending = active.filter(({ values }) => values.ends_on <= last).sort((a, b) => (a.values.ends_on < b.values.ends_on ? -1 : 1))
    const items = ending.slice(0, 200).map(({ id, name, values }) => ({
      title: name,
      text: (values.plan + ' ends on ' + values.ends_on).slice(0, 200),
      tone: 'warning',
      entry: id,
    }))
    return [
      { kind: 'stats', items: [{ label: 'Active members', value: active.length }, { label: 'End within 30 days', value: ending.length }] },
      items.length > 0 ? { kind: 'list', items } : { kind: 'text', text: 'No memberships end soon.' },
    ]
  },
}
`

export const GYM: StoredManifest = {
  schema_version: 1,
  name: 'Gym',
  icon: 'activity',
  record_fields: {
    member: [
      field('induction_on', 'Induction done on', 'date'),
      field('goal', 'Goal', 'choice', { options: ['Strength', 'Weight loss', 'Fitness', 'Rehabilitation'] }),
    ],
    program: [field('needs_induction', 'Needs an induction', 'checkbox')],
  },
  objects: [
    {
      type: 'training_plan',
      name: 'Training plan',
      fields: [
        field('name', 'Name', 'text', { required: true }),
        field('member', 'Member', 'reference', { required: true, reference_target: 'member' }),
        field('status', 'Status', 'choice', { required: true, options: ['Active', 'Finished'] }),
        field('review_on', 'Review on', 'date'),
        field('exercises', 'Exercises', 'long_text'),
      ],
      actions: [
        { id: 'review', label: 'Review', when: { field: 'status', value: 'Active' }, asks: ['exercises', 'review_on'], sets: [] },
        { id: 'finish', label: 'Finish', when: { field: 'status', value: 'Active' }, asks: [], sets: [{ field: 'status', value: 'Finished' }] },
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
      slug: 'renewals',
      title: 'Renewals',
      blocks: [{ kind: 'screen', title: 'Renewals', object_type: '$members', draw: 'renewals' }],
    },
    {
      slug: 'training_plans',
      title: 'Training plans',
      blocks: [
        {
          kind: 'table',
          title: 'Active plans',
          object_type: 'training_plan',
          columns: ['name', 'member', 'review_on'],
          filter: { field: 'status', value: 'Active' },
        },
      ],
    },
  ],
  member_panels: [
    { title: 'Visits', object_type: '$bookings', reference_field: 'member', columns: ['name', 'date', 'time', 'status'], view: 'visits' },
    { title: 'Training plans', object_type: 'training_plan', reference_field: 'member', columns: ['name', 'status', 'review_on'] },
  ],
  decisions: [{ id: 'may_train', label: 'Induction check', asked: 'booking', reads: [] }],
  sidebar: {
    groups: [
      { items: [{ app_page: 'front_desk' }, { page: 'calendar', label: 'Classes' }, { page: 'members' }, { app_page: 'renewals' }, { app_page: 'training_plans' }] },
      { label: 'Business', items: [{ page: 'programs' }, { page: 'products', label: 'Memberships' }, { page: 'sales' }, { page: 'forms' }] },
    ],
  },
  code: CODE,
  views: [{ id: 'front_desk', source: frontDesk(NOTE) }, { id: 'visits', source: visits({ one: 'visit', many: 'visits' }) }],
}
