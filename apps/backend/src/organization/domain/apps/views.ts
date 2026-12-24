import { isTagProp, readViewCss, type Schemas } from '@flowfokus/api'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { AppCode } from '../../../sandbox/service.ts'
import type { StoredManifest } from '../../db/schema.ts'
import { ApiEnv, areViewsEnabled } from '../../../env.ts'
import { BLUEPRINTS } from './blueprints.ts'
import { compileView } from './view-code.ts'
import { drawModule } from './view-draw.ts'

type ViewBlock = Extract<Schemas['AppBlock'], { kind: 'view' }>
export type Sample = { id?: string; name?: string; values?: Record<string, unknown>; names?: Record<string, string>; actions?: readonly string[] }
interface Samples {
  today: string
  now: string
  entries: readonly Sample[]
  records: Readonly<Record<string, readonly Sample[]>>
}

const fill = (prefix: string) => ({ id, name, values = {}, names = {}, actions = [] }: Sample, index: number) => ({
  id: id ?? `${prefix}-${index + 1}`,
  name: name ?? `${prefix} ${index + 1}`,
  values,
  names,
  actions,
})

const listViewBlocks = ({ pages }: Pick<StoredManifest, 'pages'>): ViewBlock[] =>
  pages.flatMap(({ blocks }) => blocks.flatMap((block) => (block.kind === 'view' ? [block] : [])))

// WHY: Our own ready-made views come from this repository, so they also work where custom ones are off, and need no test draw.
const READY_MADE: ReadonlySet<string> = new Set(BLUEPRINTS.flatMap(({ manifest }) => (manifest.views ?? []).map(({ source }) => source)))

export const isReadyMade = (source: string) => READY_MADE.has(source)
export const VIEWS_OFF = 'Custom screens are switched off here.'
export const isViewAllowed = (source: string) => Effect.map(ApiEnv, (env) => isReadyMade(source) || areViewsEnabled(env))

const wrongView = (index: number, problem: string) =>
  apiError(422, 'validation_failed', 'The app would not work like this.', { [`views.${index}.source`]: [problem] })

export const drawView = Effect.fn('Apps.drawView')(function* (organizationId: string, source: string, { today, now, entries, records }: Samples) {
  const compiled = compileView(source)
  if (!compiled.ok) return { ok: false as const, reason: compiled.reason }
  const input = {
    today,
    now,
    entries: entries.map(fill('entry')),
    records: Object.fromEntries(Object.entries(records).map(([name, list]) => [name, list.map(fill(name))])),
  }
  const answer = yield* (yield* AppCode).run({ scope: `${organizationId}:test`, reads: ['view'], source: drawModule(compiled.code), action: 'draw', input })
  if (!answer.ok) return { ok: false as const, reason: answer.reason }
  const { outline, css, used } = answer.value as { outline: string; css: string[]; used: string[] }
  const other = used.find((use) => !isTagProp(use.split(' ')[1] ?? ''))
  if (other) return { ok: false as const, reason: `${other} cannot be used in a view` }
  const refused = css.map(readViewCss).find((read) => !read.ok)
  return refused && !refused.ok ? { ok: false as const, reason: refused.problem } : { ok: true as const, outline }
})

export const requireWorkingViews = Effect.fn('Apps.requireWorkingViews')(function* (organizationId: string, manifest: StoredManifest, today: string) {
  for (const [index, { id, source }] of (manifest.views ?? []).entries()) {
    if (isReadyMade(source)) continue
    if (!(yield* isViewAllowed(source))) return yield* wrongView(index, 'cannot be used here: custom screens are switched off')
    const reads = listViewBlocks(manifest).filter(({ view }) => view === id)
    for (const { reads: more = [] } of reads) {
      const records = Object.fromEntries(more.map(({ as }) => [as, []]))
      const drawn = yield* drawView(organizationId, source, { today, now: '09:00', entries: [], records })
      if (!drawn.ok) return yield* wrongView(index, `does not draw without entries: ${drawn.reason}`)
    }
  }
})

export async function versionOf(source: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))
  return Array.from(new Uint8Array(digest).slice(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
