import type { StoredManifest } from '../../../db/schema.ts'
import { field } from './field.ts'
import { TEE_SHEET } from './views/tee-sheet.ts'
import { wall } from './views/wall.ts'

const BUGGY_WALL = { noun: 'buggy', tones: { In: 'good', Out: 'neutral', 'Out of order': 'critical' }, actions: { rent: 'Rent', return: 'Return' } }

const CODE = `export default {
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
          kind: 'view',
          title: 'Tee sheet',
          object_type: '$sessions',
          reads: [
            { as: 'bookings', object_type: '$bookings' },
            { as: 'programs', object_type: '$programs' },
            { as: 'members', object_type: '$members' },
          ],
          view: 'tee_sheet_day',
        },
      ],
    },
    {
      slug: 'buggies',
      title: 'Buggies',
      blocks: [{ kind: 'view', title: 'Buggies', object_type: 'buggy', view: 'buggy_wall' }],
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
  views: [
    { id: 'tee_sheet_day', source: TEE_SHEET },
    { id: 'buggy_wall', source: wall(BUGGY_WALL) },
  ],
}
