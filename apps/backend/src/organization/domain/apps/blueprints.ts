import type { Schemas } from '@flowfokus/api'
import type { StoredManifest } from '../../db/schema.ts'
import { freeKey } from '../objects/keys.ts'

type Field = Schemas['AppField']

const field = (id: string, label: string, kind: Field['kind'], extra: Partial<Field> = {}): Field => ({
  id,
  label,
  kind,
  required: false,
  options: [],
  ...extra,
})

const LOCKERS: StoredManifest = {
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

const EQUIPMENT: StoredManifest = {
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
  member_panels: [],
  program_panels: [
    { title: 'Equipment', object_type: 'equipment', reference_field: 'program', columns: ['name', 'condition', 'last_checked'] },
  ],
}

export const BLUEPRINTS: Schemas['AppBlueprint'][] = [
  { key: 'locker-rentals', description: 'Lockers, and the member who rents each one.', manifest: LOCKERS },
  { key: 'equipment-care', description: 'Equipment, its condition, and the repairs it needs.', manifest: EQUIPMENT },
]

export function fitBlueprint(manifest: StoredManifest, taken: ReadonlySet<string>): StoredManifest {
  const used = new Set(taken)
  const names = new Map<string, string>()
  for (const { type } of manifest.objects) {
    const free = freeKey(type, 'object', used)
    used.add(free)
    names.set(type, free)
  }
  const rename = (type: string) => names.get(type) ?? type
  const renamePanels = (panels: StoredManifest['member_panels']) =>
    panels.map((panel) => ({ ...panel, object_type: rename(panel.object_type) }))
  return {
    ...manifest,
    objects: manifest.objects.map((object) => ({ ...object, type: rename(object.type) })),
    pages: manifest.pages.map((page) => ({
      ...page,
      blocks: page.blocks.map((block) => ({ ...block, object_type: rename(block.object_type) })),
    })),
    member_panels: renamePanels(manifest.member_panels),
    ...(manifest.program_panels ? { program_panels: renamePanels(manifest.program_panels) } : {}),
    ...(manifest.sale_panels ? { sale_panels: renamePanels(manifest.sale_panels) } : {}),
    ...(manifest.site_pages
      ? { site_pages: manifest.site_pages.map((page) => ({ ...page, object_type: rename(page.object_type) })) }
      : {}),
  }
}
