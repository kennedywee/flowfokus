import type { AssistantMessage, Model, SimpleStreamOptions, TranscriptContext } from '@earendil-works/pi-ai'
import { calculateCost, createModels, type Models, type Provider } from '@earendil-works/pi-ai/models'
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic'
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream'
import type { EnvBindings } from '../env.ts'
import type { Budget } from './budget.ts'

export const BUDGET_SPENT = 'The business spent its assistant budget.'
const DEFAULT_MODEL = 'claude-haiku-5-5'
const MAX_OUTPUT_TOKENS = 16_000
const MIN_OUTPUT_TOKENS = 4_000
const PROVIDER_PROMPT_TOKENS = 2_000

const perToken = (usdPerMillion: number) => usdPerMillion / 1_000_000
const highestOutputUsd = ({ cost }: Model<string>) => perToken(Math.max(cost.output, ...(cost.tiers ?? []).map(({ output }) => output)))

export const modelRef = (env: EnvBindings) => ({
  provider: 'anthropic',
  modelId: env.ASSISTANT_MODEL?.trim() || DEFAULT_MODEL,
})

// WHY: A token is at least one byte, so the size of the request in bytes is never less than its tokens.
function highestInputUsd({ cost }: Model<string>, context: TranscriptContext): number {
  const rates = [cost, ...(cost.tiers ?? [])]
  const bytes = new TextEncoder().encode(JSON.stringify(context)).length
  return (bytes + PROVIDER_PROMPT_TOKENS) * perToken(Math.max(...rates.flatMap(({ input, cacheWrite }) => [input, cacheWrite])))
}

function outputTokensFor(model: Model<string>, usd: number, asked = MAX_OUTPUT_TOKENS): number | null {
  const affordable = Math.floor(usd / highestOutputUsd(model))
  return affordable < MIN_OUTPUT_TOKENS ? null : Math.min(MAX_OUTPUT_TOKENS, asked, affordable)
}

function costOf(model: Model<string>, { usage, stopReason, rawStopReason }: AssistantMessage, held: number): number {
  const complete = rawStopReason !== undefined || (stopReason !== 'error' && stopReason !== 'aborted')
  if (complete) return calculateCost(model, structuredClone(usage)).total
  const started = usage.input + usage.cacheRead + usage.cacheWrite > 0
  // WHY: A cut-off answer reports no final token count, so it keeps the highest cost.
  return started ? held : 0
}

const refusal = ({ api, provider, id }: Model<string>): AssistantMessage => ({
  role: 'assistant',
  content: [],
  api,
  provider,
  model: id,
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason: 'error',
  errorMessage: BUDGET_SPENT,
  timestamp: Date.now(),
})

function withinBudget(provider: Provider, budget: Budget): Provider {
  const streamSimple: Provider['streamSimple'] = (model, context, options) => {
    const events = createAssistantMessageEventStream()
    const fail = (error: AssistantMessage) => events.push({ type: 'error', reason: 'error', error })
    const forward = async () => {
      let held = 0
      let maxTokens: number | null = null
      const hold = await budget.hold((remaining) => {
        const input = highestInputUsd(model, context)
        maxTokens = outputTokensFor(model, remaining - input, options?.maxTokens)
        if (maxTokens === null) return null
        held = input + maxTokens * highestOutputUsd(model)
        return held
      })
      if (!hold || maxTokens === null) return fail(refusal(model))
      const limited: SimpleStreamOptions = { ...options, maxTokens }
      const answer = provider.streamSimple(model, context, limited)
      const settled = answer.result().then((message) => hold.settle(costOf(model, message, held)))
      for await (const event of answer) {
        if (event.type === 'done' || event.type === 'error') await settled
        if (event.type === 'error' && event.reason === 'error') console.error('Assistant model error:', event.error.errorMessage)
        events.push(event)
      }
    }
    forward().catch((error: unknown) => {
      console.error(error)
      fail({ ...refusal(model), errorMessage: 'The assistant could not reach its budget.' })
    })
    return events
  }
  return {
    ...provider,
    streamSimple,
    stream: (model, context, options) => streamSimple(model, context, { signal: options?.signal, maxTokens: options?.maxTokens }),
  }
}

export function createAssistantModels(env: EnvBindings, budget: Budget, testProvider?: Provider): Models {
  const models = createModels({
    authContext: {
      env: (name) => Promise.resolve(name === 'ANTHROPIC_API_KEY' ? env.ANTHROPIC_API_KEY?.trim() : undefined),
      fileExists: () => Promise.resolve(false),
    },
    identity: { attribution: null },
  })
  models.setProvider(withinBudget(testProvider ?? anthropicProvider(), budget))
  return models
}
