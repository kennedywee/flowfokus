import type { StoredManifest } from '../../../db/schema.ts'
import { field } from './field.ts'
import { EQUIPMENT_BOARD } from './views/boards.ts'

export const EQUIPMENT: StoredManifest = {
  schema_version: 1,
  name: 'Equipment care',
  icon: 'activity',
  objects: [
    {
      type: 'equipment',
      name: 'Equipment',
      fields: [
        field('name', 'Name', 'text', { required: true }),
        field('condition', 'Condition', 'choice', { required: true, options: ['Good', 'Needs repair', 'Out of use'] }),
        field('last_checked', 'Last checked', 'date'),
        field('program', 'Program', 'reference', { reference_target: 'program' }),
      ],
      actions: [
        {
          id: 'checked',
          label: 'Mark as checked',
          asks: ['condition'],
          sets: [{ field: 'last_checked', value: 'today' }],
        },
      ],
    },
    {
      type: 'repair',
      name: 'Repair',
      fields: [
        field('item', 'Item', 'text', { required: true }),
        field('reported_on', 'Reported on', 'date', { required: true }),
        field('done', 'Done', 'checkbox'),
        field('details', 'Details', 'long_text'),
      ],
      actions: [
        {
          id: 'finish',
          label: 'Finish',
          when: { field: 'done', value: false },
          asks: [],
          sets: [{ field: 'done', value: true }],
        },
      ],
    },
  ],
  pages: [
    {
      slug: 'equipment_board',
      title: 'Equipment board',
      blocks: [{ kind: 'view', title: 'Equipment board', object_type: 'equipment', view: 'equipment_board' }],
    },
    {
      slug: 'equipment',
      title: 'Equipment',
      blocks: [
        {
          kind: 'metric',
          title: 'Needs repair',
          object_type: 'equipment',
          filter: { field: 'condition', value: 'Needs repair' },
        },
        {
          kind: 'table',
          title: 'Equipment',
          object_type: 'equipment',
          columns: ['name', 'condition', 'last_checked', 'program'],
        },
      ],
    },
    {
      slug: 'repairs',
      title: 'Repairs',
      blocks: [
        {
          kind: 'table',
          title: 'Open repairs',
          object_type: 'repair',
          columns: ['item', 'reported_on'],
          filter: { field: 'done', value: false },
        },
        {
          kind: 'table',
          title: 'Finished repairs',
          object_type: 'repair',
          columns: ['item', 'reported_on'],
          filter: { field: 'done', value: true },
        },
      ],
    },
  ],
  views: [{ id: 'equipment_board', source: EQUIPMENT_BOARD }],
  member_panels: [],
  program_panels: [
    { title: 'Equipment', object_type: 'equipment', reference_field: 'program', columns: ['name', 'condition', 'last_checked'] },
  ],
}
