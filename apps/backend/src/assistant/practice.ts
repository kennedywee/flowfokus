import type { AssistantMessage, TranscriptContext } from '@earendil-works/pi-ai'
import type { Provider } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider, type FauxResponseStep, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { Schemas } from '@flowfokus/api'
import { BLUEPRINTS } from '../organization/domain/apps/index.ts'

type Summary = { app_id: string; name: string; archived: boolean }
type Design = { app_id: string; revision: number; live: Schemas['AppManifest'] | null; draft: Schemas['AppManifest'] | null }

const NOTE = 'Practice answer, without an AI model.'
const [BLUEPRINT] = BLUEPRINTS

const PAGES: readonly (readonly [asked: RegExp, tool: string, input: Parameters<typeof fauxToolCall>[1]])[] = [
  [/\bform\b|waiver/i, 'draft_form', { name: 'Waiver', asked: 'once', fields: [{ label: 'I accept the risk', kind: 'checkbox', required: true }] }],
  [/\bclass\b|program/i, 'draft_program', {
    name: 'Yoga', kind: 'group_class', capacity: 12, duration_minutes: 60, schedule: { time: '18:30', weeks: 4, weekdays: ['monday', 'wednesday'] },
  }],
  [/membership|\bpass\b/i, 'draft_product', {
    name: 'Unlimited', kind: 'membership', variants: [{ amount: '120', duration_days: 30, benefits: [{ kind: 'gym_access', name: 'General access' }] }],
  }],
  [/metaobject/i, 'draft_metaobject', { name: 'Coach profile', fields: [{ label: 'Name', kind: 'text', required: true }] }],
  [/members/i, 'open_page', { page: 'members' }],
]

const use = (name: string, input: Parameters<typeof fauxToolCall>[1] = {}) =>
  fauxAssistantMessage([fauxToolCall(name, input)], { stopReason: 'toolUse' })

function resultsOf({ messages }: TranscriptContext): Map<string, unknown> {
  const last = messages.map(({ role }) => role).lastIndexOf('user')
  return new Map(
    messages.slice(last).flatMap((message) => {
      if (message.role !== 'toolResult' || message.isError) return []
      const [block] = message.content
      return block?.type === 'text' ? [[message.toolName, JSON.parse(block.text) as unknown] as const] : []
    }),
  )
}

function askedOf({ messages }: TranscriptContext): string {
  const content = messages.filter(({ role }) => role === 'user').at(-1)?.content
  const last = Array.isArray(content) ? content.at(-1) : content
  return typeof last === 'string' ? last : last?.type === 'text' ? last.text : ''
}

type Member = { id: string; name: string }

function renameMember(results: Map<string, unknown>): AssistantMessage {
  const members = results.get('read_records') as { records: Member[] } | undefined
  if (!members) return use('read_records', { action: 'listStaffMembers' })
  const [member] = members.records
  if (!member) return fauxAssistantMessage(`${NOTE} The business has no members.`)
  if (results.has('propose_change')) return fauxAssistantMessage(`${NOTE} Here is the new name.`)
  const name = member.name.endsWith(' Tan') ? member.name.slice(0, -4) : `${member.name} Tan`
  return use('propose_change', { action: 'updateStaffMember', params: { id: member.id }, body: { name } })
}

function countSales(results: Map<string, unknown>): AssistantMessage {
  const total = results.get('total_records') as { count: number; total_minor: string } | undefined
  if (!total) return use('total_records', { action: 'listStaffSales', sum: ['total_minor'] })
  return fauxAssistantMessage(`${NOTE} ${total.count} sales, ${total.total_minor}.`)
}

const KINDS: readonly (readonly [asked: RegExp, key: string])[] = [
  [/golf/i, 'golf-club'],
  [/fight|boxing|muay thai|martial/i, 'fighting-gym'],
  [/pilates/i, 'pilates-studio'],
  [/spa\b|massage/i, 'spa'],
  [/\bgym/i, 'gym'],
]

function answer(context: TranscriptContext): AssistantMessage {
  const results = resultsOf(context)
  const asked = askedOf(context)
  if (asked === 'Confirmed') return fauxAssistantMessage(`${NOTE} I saw what you confirmed.`)
  if (/rename/i.test(asked)) return renameMember(results)
  if (/how many|how much/i.test(asked)) return countSales(results)
  const page = PAGES.find(([pattern]) => pattern.test(asked))
  if (page) return results.has(page[1]) ? fauxAssistantMessage(`${NOTE} The page is open. Check it, then save it.`) : use(page[1], page[2])
  const kind = KINDS.find(([pattern]) => pattern.test(asked))
  if (kind) {
    if (!results.has('get_blueprint')) return use('get_blueprint', { key: kind[1] })
    if (!results.has('create_app_draft')) return use('create_app_draft', { blueprint: kind[1] })
    return fauxAssistantMessage(`${NOTE} The draft is ready. Look at it, then apply it.`)
  }
  const apps = results.get('list_apps') as Summary[] | undefined
  if (!apps || !BLUEPRINT) return use('list_apps')
  if (results.has('create_app_draft') || results.has('save_app_draft')) {
    return fauxAssistantMessage(`${NOTE} The draft of ${BLUEPRINT.manifest.name} is ready. Look at it, then apply it.`)
  }
  const existing = apps.find(({ name, archived }) => name.startsWith(BLUEPRINT.manifest.name) && !archived)
  if (!existing) return use('create_app_draft', { manifest: structuredClone(BLUEPRINT.manifest) as never })
  const design = results.get('get_app') as Design | undefined
  if (!design) return use('get_app', { app_id: existing.app_id })
  const manifest = design.draft ?? design.live ?? BLUEPRINT.manifest
  const name = manifest.name === BLUEPRINT.manifest.name ? `${manifest.name} 2` : BLUEPRINT.manifest.name
  return use('save_app_draft', { app_id: design.app_id, revision: design.revision, manifest: { ...structuredClone(manifest), name } as never })
}

export function practiceProvider(): Provider {
  const model = fauxProvider({
    provider: 'anthropic',
    models: [{ id: 'claude-haiku-5-5', reasoning: true, cost: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } }],
    tokensPerSecond: 40,
  })
  const next: FauxResponseStep = (context) => {
    model.appendResponses([next])
    return answer(context)
  }
  model.setResponses([next])
  return model.provider
}
