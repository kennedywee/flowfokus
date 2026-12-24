import type { Schemas } from '@flowfokus/api'
import { listPanels } from './panels.ts'
import { add, findRepeats, type Problems } from './parts.ts'
import { compileView } from './view-code.ts'

type Block = Schemas['AppBlock']

export const usesReads = (block: Block) => block.kind === 'screen' || block.kind === 'view'
export const readsOf = (block: Block): readonly Schemas['AppRead'][] => (usesReads(block) ? (block.reads ?? []) : [])

type Manifest = Schemas['AppManifest']

export interface ViewUse {
  view: string
  object_type: string
  title: string
  path: string
  reads: readonly Schemas['AppRead'][]
  place: 'page' | 'section' | 'site'
}

export const listViewUses = (manifest: Manifest): ViewUse[] => [
  ...manifest.pages.flatMap(({ blocks }, p) =>
    blocks.flatMap((block, b) => (block.kind === 'view' ? [{ view: block.view, object_type: block.object_type, title: block.title, path: `pages.${p}.blocks.${b}`, reads: readsOf(block), place: 'page' as const }] : [])),
  ),
  ...listPanels(manifest).flatMap(({ part, index, panel: { view, object_type, title, reads = [] } }) =>
    view ? [{ view, object_type, title, path: `${part}.${index}`, reads, place: 'section' as const }] : [],
  ),
  ...(manifest.site_pages ?? []).flatMap(({ view, object_type, title }, index) => (view ? [{ view, object_type, title, path: `site_pages.${index}`, reads: [], place: 'site' as const }] : [])),
]

export function checkViews(manifest: Manifest, problems: Problems): void {
  const { views = [] } = manifest
  const drawn = new Map<string, string>()
  for (const { view, object_type: type, path } of listViewUses(manifest)) {
    if (!views.some(({ id }) => id === view)) add(problems, `${path}.view`, 'is not a view of this app')
    // WHY: A view reads the fields of one object, so with the entries of another it would show nothing and give no error.
    if ((drawn.get(view) ?? type) !== type) add(problems, `${path}.view`, `already shows ${drawn.get(view)}. Write another view for ${type}`)
    drawn.set(view, drawn.get(view) ?? type)
  }
  for (const index of findRepeats(views.map(({ id }) => id))) add(problems, `views.${index}.id`, 'is used twice')
  for (const [index, { source }] of views.entries()) {
    const compiled = compileView(source)
    if (!compiled.ok) add(problems, `views.${index}.source`, compiled.reason)
  }
}
