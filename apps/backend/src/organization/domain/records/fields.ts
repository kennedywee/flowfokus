import type { Permission, Schemas } from '@flowfokus/api'
import type { StoredField } from '../../db/schema.ts'

type Extra = Partial<Pick<StoredField, 'options' | 'reference_target'>>
export type RecordName = 'member' | 'program' | 'session' | 'booking' | 'sale'

export interface RecordKind {
  type: string
  record: RecordName
  name: string
  needs: readonly Permission[]
  fields: readonly StoredField[]
}

const field = (id: string, label: string, kind: StoredField['kind'], extra: Extra = {}): StoredField => ({
  id,
  label,
  kind,
  required: false,
  highlight: false,
  options: [],
  ...extra,
})

const member = field('member', 'Member', 'reference', { reference_target: 'member' })
const program = field('program', 'Program', 'reference', { reference_target: 'program' })

export const PROGRAM_KIND_NAME: Record<Schemas['ProgramKind'], string> = {
  group_class: 'Group class',
  event: 'Event',
  appointment: 'Appointment',
}
export const MEMBERSHIP_STATES = ['Active', 'Upcoming', 'Ended', 'None'] as const
export const BOOKING_STATES = ['Booked', 'Here'] as const
export const SALE_STATES = ['Unpaid', 'Partly paid', 'Paid', 'Void'] as const

// WHY: An app cannot name an object like this, so its own types never take the type of a built-in record.
export const RECORD_KINDS: readonly RecordKind[] = [
  {
    type: '$members',
    record: 'member',
    name: 'Member',
    needs: ['members:read'],
    fields: [
      field('name', 'Name', 'text'),
      field('email', 'Email', 'text'),
      field('membership', 'Membership', 'choice', { options: [...MEMBERSHIP_STATES] }),
      field('plan', 'Plan', 'text'),
      field('ends_on', 'Membership ends', 'date'),
      field('owes', 'Owes', 'number'),
      field('joined_on', 'Joined', 'date'),
    ],
  },
  {
    type: '$programs',
    record: 'program',
    name: 'Program',
    needs: ['programs:read'],
    fields: [
      field('name', 'Name', 'text'),
      field('kind', 'Kind', 'choice', { options: Object.values(PROGRAM_KIND_NAME) }),
      field('location', 'Location', 'text'),
      field('capacity', 'Spots', 'number'),
      field('minutes', 'Minutes', 'number'),
      field('published', 'Published', 'checkbox'),
    ],
  },
  {
    type: '$sessions',
    record: 'session',
    name: 'Session',
    needs: ['programs:read'],
    fields: [
      field('name', 'Name', 'text'),
      program,
      field('date', 'Date', 'date'),
      field('time', 'Time', 'text'),
      field('location', 'Location', 'text'),
      field('capacity', 'Spots', 'number'),
      field('booked', 'Booked', 'number'),
      field('free', 'Free spots', 'number'),
    ],
  },
  {
    type: '$bookings',
    record: 'booking',
    name: 'Booking',
    needs: ['programs:read', 'members:read'],
    fields: [
      field('name', 'Name', 'text'),
      member,
      program,
      field('date', 'Date', 'date'),
      field('time', 'Time', 'text'),
      field('status', 'Status', 'choice', { options: [...BOOKING_STATES] }),
    ],
  },
  {
    type: '$sales',
    record: 'sale',
    name: 'Sale',
    needs: ['purchases:read'],
    fields: [
      field('number', 'Number', 'text'),
      member,
      field('product', 'Product', 'text'),
      field('total', 'Total', 'number'),
      field('owes', 'Owes', 'number'),
      field('status', 'Payment', 'choice', { options: [...SALE_STATES] }),
      field('delivered', 'Delivered', 'checkbox'),
      field('sold_on', 'Sold on', 'date'),
    ],
  },
]

export const findRecordKind = (type: string) => RECORD_KINDS.find((kind) => kind.type === type)
export const RECORD_TYPES = RECORD_KINDS.map(({ type }) => type)

export const mayRead = ({ needs }: RecordKind, permissions: readonly Permission[]) =>
  needs.every((permission) => permissions.includes(permission))
