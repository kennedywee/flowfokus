import type { Schemas } from '@flowfokus/api'

type Manifest = Schemas['AppManifest']

const PARTS = [
  { target: 'member', part: 'member_panels' },
  { target: 'program', part: 'program_panels' },
  { target: 'sale', part: 'sale_panels' },
] as const

export const listPanels = (manifest: Manifest) =>
  PARTS.flatMap(({ target, part }) => (manifest[part] ?? []).map((panel, index) => ({ target, part, index, panel })))

// WHY: A preview has one name for a page or a section. The number says which section of the change it is.
export const panelSlug = ({ part, index }: { part: string; index: number }) => `${part}-${index}`
export const findPanel = (manifest: Manifest, slug: string) => listPanels(manifest).find((shown) => panelSlug(shown) === slug)

export function listSections({ appId, slug, manifest }: { appId: string; slug: string; manifest: Manifest }) {
  const uses = new Map<string, number>()
  return listPanels(manifest).map(({ target, panel }) => {
    const base = [appId, panel.object_type, panel.reference_field].join('/')
    const use = (uses.get(base) ?? 0) + 1
    uses.set(base, use)
    return { key: use === 1 ? base : `${base}/${use}`, appId, slug, target, panel, manifest }
  })
}

export function inOrder<T extends { key: string }>(sections: readonly T[], order: readonly string[]): T[] {
  const placeOf = ({ key }: T) => (order.includes(key) ? order.indexOf(key) : order.length)
  return [...sections].sort((a, b) => placeOf(a) - placeOf(b))
}
