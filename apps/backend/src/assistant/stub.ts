import type { Schemas } from '@flowfokus/api'
import type { AgentCaller } from '../organization/caller.ts'

export type AssistantRefusal = 'busy' | 'budget_spent' | 'not_found'
export type ChatAnswer = { ok: true; data: Schemas['AssistantChat'] } | { ok: false; reason: AssistantRefusal }

export interface ChatInput {
  text: string
  appId: string | null
  requestId: string
}

export interface AssistantStub {
  overview(userId: string): Promise<Omit<Schemas['Assistant'], 'available'>>
  start(caller: AgentCaller, input: ChatInput): Promise<ChatAnswer>
  read(userId: string, chatId: string): Promise<ChatAnswer>
  send(caller: AgentCaller, chatId: string, input: ChatInput): Promise<ChatAnswer>
  stop(userId: string, chatId: string): Promise<ChatAnswer>
}

export interface AssistantNamespace {
  getByName(organizationId: string): AssistantStub
}
