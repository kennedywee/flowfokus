import type { Schemas } from '@flowfokus/api'
import { add, findRepeats, type Problems } from './parts.ts'
import { compileView } from './view-code.ts'

type Block = Schemas['AppBlock']

export const usesReads = (block: Block) => block.kind === 'screen' || block.kind === 'view'
export const readsOf = (block: Block): readonly Schemas['AppRead'][] => (usesReads(block) ? (block.reads ?? []) : [])

export function checkViews({ pages, views = [] }: Schemas['AppManifest'], problems: Problems): void {
  for (const [p, { blocks }] of pages.entries()) {
    for (const [b, block] of blocks.entries()) {
      if (block.kind !== 'view') continue
      if (!views.some(({ id }) => id === block.view)) add(problems, `pages.${p}.blocks.${b}.view`, 'is not a view of this app')
    }
  }
  for (const index of findRepeats(views.map(({ id }) => id))) add(problems, `views.${index}.id`, 'is used twice')
  for (const [index, { source }] of views.entries()) {
    const compiled = compileView(source)
    if (!compiled.ok) add(problems, `views.${index}.source`, compiled.reason)
  }
}
