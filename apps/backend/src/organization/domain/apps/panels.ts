import type { Schemas } from '@flowfokus/api'

type Manifest = Schemas['AppManifest']

const PARTS = [
  { target: 'member', part: 'member_panels' },
  { target: 'program', part: 'program_panels' },
  { target: 'sale', part: 'sale_panels' },
] as const

export const listPanels = (manifest: Manifest) =>
  PARTS.flatMap(({ target, part }) => (manifest[part] ?? []).map((panel, index) => ({ target, part, index, panel })))

export const sectionKey = (appId: string, { object_type, reference_field }: Schemas['AppRecordPanel']) =>
  [appId, object_type, reference_field].join('/')

export function inOrder<T extends { key: string }>(sections: readonly T[], order: readonly string[]): T[] {
  const placeOf = ({ key }: T) => (order.includes(key) ? order.indexOf(key) : order.length)
  return [...sections].sort((a, b) => placeOf(a) - placeOf(b))
}
