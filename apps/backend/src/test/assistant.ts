import type { AssistantMessage } from '@earendil-works/pi-ai'
import { fauxAssistantMessage, type FauxContentBlock, fauxProvider, type FauxResponseStep, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { Schemas } from '@flowfokus/api'
import { expect } from 'bun:test'
import { createGym, NOW } from './gym.ts'

type Assistant = Schemas['Assistant']
export type Chat = Schemas['AssistantChat']
export type ToolInput = Parameters<typeof fauxToolCall>[1]
export type Clock = { now: Date }

const PRICES = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }

export const call = (name: string, input: ToolInput = {}) => fauxToolCall(name, input)
export const use = (...blocks: FauxContentBlock[]) => fauxAssistantMessage(blocks, { stopReason: 'toolUse' })

export async function openAssistant(answers: FauxResponseStep[], { clock = { now: NOW }, key = 'test-key', on = true, speed }: { clock?: Clock; key?: string; on?: boolean; speed?: number } = {}) {
  const model = fauxProvider({ provider: 'anthropic', models: [{ id: 'claude-haiku-5-5', reasoning: true, cost: PRICES }], ...(speed ? { tokensPerSecond: speed } : {}) })
  const seen: string[] = []
  model.setResponses(
    answers.map((answer) => (context, options, state, used): AssistantMessage | Promise<AssistantMessage> => {
      seen.push(JSON.stringify(context.messages))
      return typeof answer === 'function' ? answer(context, options, state, used) : answer
    }),
  )
  const gym = await createGym(clock, { ANTHROPIC_API_KEY: key }, model.provider)
  if (!on) gym.directory.exec("UPDATE features SET state = 'off' WHERE key = 'assistant'")
  const read = async (id: string) => (await gym.staff<Chat>('GET', `/staff/assistant/chats/${id}`)).data
  const settle = async (id: string) => {
    for (let round = 0; round < 400; round += 1) {
      const chat = await read(id)
      if (chat.state === 'idle') return chat
      await Bun.sleep(5)
    }
    throw new Error('The assistant did not finish.')
  }
  const ask = async (text: string, body: object = {}) => {
    const started = await gym.staff<Chat>('POST', '/staff/assistant/chats', { text, ...body })
    expect(started.status).toBe(201)
    return settle(started.data.id)
  }
  const overview = async () => (await gym.staff<Assistant>('GET', '/staff/assistant')).data
  return { gym, clock, model, seen, ask, read, settle, overview }
}
