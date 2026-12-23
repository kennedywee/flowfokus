import type { StoredManifest } from '../../../db/schema.ts'
import { field } from './field.ts'

const CODE = `const dayName = (day) =>
  new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

export default {
  may_play({ member, program, session }) {
    if (!program.values.course) return { allow: true }
    const rights = member.values.playing_rights
    if (rights === 'Social') return { refuse: 'A social membership does not include the course.' }
    if (rights === 'Weekday' && (session.weekday === 0 || session.weekday === 6)) {
      return { refuse: 'A weekday membership does not include weekends.' }
    }
    const limit = program.values.highest_handicap
    if (limit !== undefined && !(member.values.handicap <= limit)) {
      return { refuse: program.name + ' needs a handicap of ' + limit + ' or lower.' }
    }
    return { allow: true }
  },
  tee_sheet({ entries, records, today }) {
    const courses = new Set(records.programs.filter(({ values }) => values.course).map(({ id }) => id))
    if (courses.size === 0) return [{ kind: 'text', text: 'No program is marked as a golf course.' }]
    const times = entries.filter(({ values }) => courses.has(values.program))
    const days = [...new Set(times.map(({ values }) => values.date))].slice(0, 7)
    if (days.length === 0) return [{ kind: 'text', text: 'No tee times are planned.' }]
    const sheets = days.flatMap((date) => [...courses].map((course) => ({
      name: (date === today ? 'Today' : dayName(date)) + ' · ' + records.programs.find(({ id }) => id === course).name,
      times: times.filter(({ values }) => values.date === date && values.program === course),
    })))
    return sheets.filter((sheet) => sheet.times.length > 0).slice(0, 25).map((sheet) => ({
      kind: 'group',
      title: sheet.name.slice(0, 100),
      items: [{
        kind: 'grid',
        columns: 4,
        items: sheet.times.slice(0, 80).map(({ id, values }) => {
          const players = records.bookings.filter((booking) => booking.values.session === id).map(({ name }) => name)
          const free = values.free > 0 ? values.free + ' free' : 'Full'
          return {
            title: values.time,
            text: [...players, free].join(', ').slice(0, 200),
            tone: values.free > 0 ? 'good' : 'neutral',
            entry: id,
          }
        }),
      }],
    }))
  },
  enter_score({ entry, answers, members }) {
    const handicap = members.member?.values.handicap
    if (handicap === undefined) return { refuse: 'Add the handicap of the player first.' }
    return { set: { played_handicap: handicap, net: answers.gross - Math.round(handicap) } }
  },
  leaderboard({ entries }) {
    const played = entries.filter(({ values }) => values.net !== undefined)
    const events = [...new Set(played.map(({ values }) => values.competition))].slice(0, 20)
    if (events.length === 0) return [{ kind: 'text', text: 'No scores yet.' }]
    return events.map((event) => ({
      kind: 'group',
      title: event.slice(0, 100),
      items: [{
        kind: 'list',
        items: played
          .filter(({ values }) => values.competition === event)
          .sort((a, b) => a.values.net - b.values.net)
          .slice(0, 25)
          .map(({ id, values, names }, index) => ({
            title: (index + 1 + '. ' + (names.member ?? 'Player')).slice(0, 100),
            text: 'Net ' + values.net + ', gross ' + values.gross,
            entry: id,
          })),
      }],
    }))
  },
}
`

export const GOLF_CLUB: StoredManifest = {
  schema_version: 1,
  name: 'Golf club',
  icon: 'location',
  record_fields: {
    member: [
      field('playing_rights', 'Playing rights', 'choice', { options: ['Full', 'Weekday', 'Social'] }),
      field('handicap', 'Handicap', 'number'),
    ],
    program: [
      field('course', 'Golf course', 'checkbox'),
      field('highest_handicap', 'Highest handicap', 'number'),
    ],
  },
  objects: [
    {
      type: 'buggy',
      name: 'Buggy',
      fields: [
        field('number', 'Number', 'text', { required: true }),
        field('status', 'Status', 'choice', { required: true, options: ['In', 'Out', 'Out of order'] }),
        field('member', 'Player', 'reference', { reference_target: 'member' }),
        field('price', 'Price', 'reference', { reference_target: 'price' }),
        field('sale', 'Sale', 'reference', { reference_target: 'sale' }),
      ],
      rules: [{ kind: 'unique', field: 'number' }],
      actions: [
        {
          id: 'rent',
          label: 'Rent',
          when: { field: 'status', value: 'In' },
          asks: ['member', 'price'],
          sets: [{ field: 'status', value: 'Out' }],
          sale: { member: 'member', price: 'price', sale: 'sale' },
        },
        {
          id: 'return',
          label: 'Return',
          when: { field: 'status', value: 'Out' },
          asks: [],
          sets: [
            { field: 'status', value: 'In' },
            { field: 'member', value: null },
            { field: 'price', value: null },
            { field: 'sale', value: null },
          ],
        },
      ],
    },
    {
      type: 'score',
      name: 'Score',
      fields: [
        field('competition', 'Competition', 'text', { required: true }),
        field('member', 'Player', 'reference', { required: true, reference_target: 'member' }),
        field('played_on', 'Date', 'date', { required: true }),
        field('gross', 'Gross score', 'number'),
        field('played_handicap', 'Handicap', 'number'),
        field('net', 'Net score', 'number'),
      ],
      actions: [
        { id: 'enter_score', label: 'Enter score', asks: ['gross'], sets: [], code: { reads: ['members'], sets: ['played_handicap', 'net'] } },
      ],
    },
  ],
  pages: [
    {
      slug: 'tee_sheet',
      title: 'Tee sheet',
      blocks: [
        {
          kind: 'screen',
          title: 'Tee sheet',
          object_type: '$sessions',
          reads: [
            { as: 'bookings', object_type: '$bookings' },
            { as: 'programs', object_type: '$programs' },
          ],
          draw: 'tee_sheet',
        },
      ],
    },
    {
      slug: 'buggies',
      title: 'Buggies',
      blocks: [
        { kind: 'metric', title: 'In', object_type: 'buggy', filter: { field: 'status', value: 'In' } },
        { kind: 'metric', title: 'Out', object_type: 'buggy', filter: { field: 'status', value: 'Out' } },
        { kind: 'table', title: 'Buggies', object_type: 'buggy', columns: ['number', 'status', 'member', 'sale'] },
      ],
    },
    {
      slug: 'competitions',
      title: 'Competitions',
      blocks: [
        { kind: 'screen', title: 'Leaderboard', object_type: 'score', draw: 'leaderboard' },
        { kind: 'table', title: 'Players', object_type: 'score', columns: ['competition', 'member', 'played_on', 'gross', 'net'] },
      ],
    },
  ],
  member_panels: [
    { title: 'Scores', object_type: 'score', reference_field: 'member', columns: ['competition', 'played_on', 'gross', 'net'] },
  ],
  decisions: [{ id: 'may_play', label: 'Playing rights', asked: 'booking', reads: [] }],
  sidebar: {
    groups: [
      { items: [{ app_page: 'tee_sheet' }, { page: 'calendar' }, { page: 'members' }] },
      { label: 'Club', items: [{ app_page: 'buggies' }, { app_page: 'competitions' }] },
      {
        label: 'Business',
        items: [{ page: 'programs', label: 'Courses and lessons' }, { page: 'products', label: 'Memberships and fees' }, { page: 'sales' }],
      },
    ],
  },
  code: CODE,
}
