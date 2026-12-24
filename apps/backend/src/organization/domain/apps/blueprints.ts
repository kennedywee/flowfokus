import type { Schemas } from '@flowfokus/api'
import type { StoredManifest } from '../../db/schema.ts'
import { freeKey } from '../objects/keys.ts'
import { EQUIPMENT } from './blueprints/equipment-care.ts'
import { FIGHTING_GYM } from './blueprints/fighting-gym.ts'
import { GOLF_CLUB } from './blueprints/golf-club.ts'
import { GYM } from './blueprints/gym.ts'
import { LOCKERS } from './blueprints/locker-rentals.ts'
import { PILATES } from './blueprints/pilates-studio.ts'
import { SPA } from './blueprints/spa.ts'

export const BLUEPRINTS: Schemas['AppBlueprint'][] = [
  { key: 'locker-rentals', description: 'Lockers, and the member who rents each one.', manifest: LOCKERS },
  { key: 'equipment-care', description: 'Equipment, its condition, and the repairs it needs.', manifest: EQUIPMENT },
  { key: 'gym', description: 'A whole gym: inductions, memberships that end soon, and training plans.', manifest: GYM },
  { key: 'fighting-gym', description: 'A whole fighting gym: belts, gradings, bouts, and who may spar.', manifest: FIGHTING_GYM },
  { key: 'golf-club', description: 'A whole golf club: tee sheet, playing rights, handicaps, buggies, and scores.', manifest: GOLF_CLUB },
  { key: 'pilates-studio', description: 'A whole Pilates studio: levels, care notes, and the classes of the day.', manifest: PILATES },
  { key: 'spa', description: 'A whole spa or massage business: preferences, health checks, rooms, and treatment notes.', manifest: SPA },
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
  const renameReads = (reads: readonly Schemas['AppRead'][]) => reads.map((read) => ({ ...read, object_type: rename(read.object_type) }))
  const renamePanels = (panels: StoredManifest['member_panels']) =>
    panels.map((panel) => ({ ...panel, object_type: rename(panel.object_type), ...(panel.reads ? { reads: renameReads(panel.reads) } : {}) }))
  return {
    ...manifest,
    objects: manifest.objects.map((object) => ({ ...object, type: rename(object.type) })),
    pages: manifest.pages.map((page) => ({
      ...page,
      blocks: page.blocks.map((block) => ({
        ...block,
        object_type: rename(block.object_type),
        ...('reads' in block && block.reads ? { reads: renameReads(block.reads) } : {}),
      })),
    })),
    member_panels: renamePanels(manifest.member_panels),
    ...(manifest.decisions
      ? { decisions: manifest.decisions.map((decision) => ({ ...decision, reads: renameReads(decision.reads) })) }
      : {}),
    ...(manifest.program_panels ? { program_panels: renamePanels(manifest.program_panels) } : {}),
    ...(manifest.sale_panels ? { sale_panels: renamePanels(manifest.sale_panels) } : {}),
    ...(manifest.site_pages
      ? { site_pages: manifest.site_pages.map((page) => ({ ...page, object_type: rename(page.object_type) })) }
      : {}),
  }
}
