import type { Schemas } from '@flowfokus/api'
import type { StaffAnswer, StaffRequest } from '../gateway/as-staff.ts'
import type { AgentCaller } from '../organization/caller.ts'

export type AssistantRefusal = 'busy' | 'budget_spent' | 'change_closed' | 'not_found'
export type ChatAnswer = { ok: true; data: Schemas['AssistantChat'] } | { ok: false; reason: AssistantRefusal }

export type ClaimAnswer = { ok: true; request: StaffRequest } | { ok: false; reason: AssistantRefusal }

export interface ChatInput {
  text: string
  appId: string | null
  screen: Schemas['AssistantScreen'] | null
  requestId: string
}

export interface AssistantStub {
  overview(userId: string): Promise<Omit<Schemas['Assistant'], 'available'>>
  start(caller: AgentCaller, input: ChatInput): Promise<ChatAnswer>
  read(userId: string, chatId: string): Promise<ChatAnswer>
  send(caller: AgentCaller, chatId: string, input: ChatInput): Promise<ChatAnswer>
  stop(userId: string, chatId: string): Promise<ChatAnswer>
  claimChange(userId: string, chatId: string, changeId: string): Promise<ClaimAnswer>
  readChange(userId: string, chatId: string, changeId: string): Promise<ClaimAnswer>
  settleChange(caller: AgentCaller, chatId: string, changeId: string, answer: StaffAnswer): Promise<ChatAnswer>
  dismissChange(userId: string, chatId: string, changeId: string): Promise<ChatAnswer>
  saveDraft(userId: string, chatId: string, draftId: string): Promise<ChatAnswer>
}

export interface AssistantNamespace {
  getByName(organizationId: string): AssistantStub
}
