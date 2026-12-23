import type { StoredManifest } from '../../../db/schema.ts'
import { field } from './field.ts'

export const LOCKERS: StoredManifest = {
  schema_version: 1,
  name: 'Locker rentals',
  icon: 'item',
  objects: [
    {
      type: 'locker',
      name: 'Locker',
      fields: [
        field('number', 'Number', 'text', { required: true }),
        field('status', 'Status', 'choice', { required: true, options: ['Free', 'Rented', 'Out of order'] }),
        field('member', 'Member', 'reference', { reference_target: 'member' }),
        field('rented_until', 'Rented until', 'date'),
        field('notes', 'Notes', 'long_text'),
      ],
      rules: [
        { kind: 'unique', field: 'number' },
        { kind: 'needed_when', field: 'member', when: { field: 'status', value: 'Rented' } },
      ],
      actions: [
        {
          id: 'rent',
          label: 'Rent',
          when: { field: 'status', value: 'Free' },
          asks: ['member', 'rented_until'],
          sets: [{ field: 'status', value: 'Rented' }],
        },
        {
          id: 'release',
          label: 'Release',
          when: { field: 'status', value: 'Rented' },
          asks: [],
          sets: [
            { field: 'status', value: 'Free' },
            { field: 'member', value: null },
            { field: 'rented_until', value: null },
          ],
        },
      ],
    },
  ],
  pages: [
    {
      slug: 'lockers',
      title: 'Lockers',
      blocks: [
        { kind: 'metric', title: 'Free', object_type: 'locker', filter: { field: 'status', value: 'Free' } },
        { kind: 'metric', title: 'Rented', object_type: 'locker', filter: { field: 'status', value: 'Rented' } },
        {
          kind: 'table',
          title: 'Lockers',
          object_type: 'locker',
          columns: ['number', 'status', 'member', 'rented_until'],
        },
      ],
    },
  ],
  member_panels: [
    { title: 'Lockers', object_type: 'locker', reference_field: 'member', columns: ['number', 'rented_until'] },
  ],
}
