import type { Schemas } from '@flowfokus/api'

type Manifest = Schemas['AppManifest']

const PARTS = [
  { target: 'member', part: 'member_panels' },
  { target: 'program', part: 'program_panels' },
  { target: 'sale', part: 'sale_panels' },
] as const

export const listPanels = (manifest: Manifest) =>
  PARTS.flatMap(({ target, part }) => (manifest[part] ?? []).map((panel, index) => ({ target, part, index, panel })))

export function listSections(appId: string, manifest: Manifest) {
  const uses = new Map<string, number>()
  return listPanels(manifest).map(({ target, panel }) => {
    const base = [appId, panel.object_type, panel.reference_field].join('/')
    const use = (uses.get(base) ?? 0) + 1
    uses.set(base, use)
    return { key: use === 1 ? base : `${base}/${use}`, appId, target, panel, manifest }
  })
}

export function inOrder<T extends { key: string }>(sections: readonly T[], order: readonly string[]): T[] {
  const placeOf = ({ key }: T) => (order.includes(key) ? order.indexOf(key) : order.length)
  return [...sections].sort((a, b) => placeOf(a) - placeOf(b))
}
