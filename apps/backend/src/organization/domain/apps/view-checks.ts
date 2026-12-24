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
  title: string
  path: string
  reads: readonly Schemas['AppRead'][]
  target?: Schemas['ScreenName']
}

export const listViewUses = (manifest: Manifest): ViewUse[] => [
  ...manifest.pages.flatMap(({ blocks }, p) =>
    blocks.flatMap((block, b) => (block.kind === 'view' ? [{ view: block.view, title: block.title, path: `pages.${p}.blocks.${b}`, reads: readsOf(block) }] : [])),
  ),
  ...listPanels(manifest).flatMap(({ target, part, index, panel: { view, title, reads = [] } }) =>
    view ? [{ view, title, path: `${part}.${index}`, reads, target }] : [],
  ),
]

export function checkViews(manifest: Manifest, problems: Problems): void {
  const { views = [] } = manifest
  for (const { view, path } of listViewUses(manifest)) {
    if (!views.some(({ id }) => id === view)) add(problems, `${path}.view`, 'is not a view of this app')
  }
  for (const index of findRepeats(views.map(({ id }) => id))) add(problems, `views.${index}.id`, 'is used twice')
  for (const [index, { source }] of views.entries()) {
    const compiled = compileView(source)
    if (!compiled.ok) add(problems, `views.${index}.source`, compiled.reason)
  }
}
