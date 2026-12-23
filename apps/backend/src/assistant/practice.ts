import type { AssistantMessage, TranscriptContext } from '@earendil-works/pi-ai'
import type { Provider } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider, type FauxResponseStep, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { Schemas } from '@flowfokus/api'
import { BLUEPRINTS } from '../organization/domain/apps/index.ts'

type Summary = { app_id: string; name: string; archived: boolean }
type Design = { app_id: string; revision: number; live: Schemas['AppManifest'] | null; draft: Schemas['AppManifest'] | null }

const NOTE = 'Practice answer, without an AI model.'
const [BLUEPRINT] = BLUEPRINTS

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

function answer(context: TranscriptContext): AssistantMessage {
  const results = resultsOf(context)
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
