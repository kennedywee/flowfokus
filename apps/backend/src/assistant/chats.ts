import type { Schemas } from '@flowfokus/api'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import {
  AssistantEntry,
  type ConversationId,
  defineDoc,
  defineDocFamily,
  type EntryRecord,
  type LiveState,
  ToolResultEntry,
  type Tx,
  UserEntry,
} from '@earendil-works/pi-durable'
import type { AgentCaller } from '../organization/caller.ts'
import type { OpenedPage } from '../organization/domain/apps/page-tools.ts'
import { BUDGET_SPENT } from './model.ts'

const MAX_LISTED = 20
const MAX_TITLE = 80
const LIVE = 'live'

type Message = Schemas['AssistantMessage']

type Chat = {
  title: string
  caller: (AgentCaller & { at: number }) | null
  app: { id: string; revision: number } | null
  destination?: Schemas['AssistantDestination']
}

export const ChatDoc = defineDoc<Chat>({
  kind: 'flowfokus.chat',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ title: '', caller: null, app: null }),
  checkpointWhen: () => true,
})

export const ChatList = defineDocFamily<{ chats: { id: ConversationId; title: string; at: number }[] }, null>({
  family: true,
  kind: 'flowfokus.chat-list',
  version: 1,
  scope: 'session',
  initial: () => ({ chats: [] }),
  checkpointWhen: () => true,
})

export const ChatRequest = defineDocFamily<{ chatId: ConversationId | null }, null>({
  family: true,
  kind: 'flowfokus.chat-request',
  version: 1,
  scope: 'session',
  initial: () => ({ chatId: null }),
  checkpointWhen: () => true,
})

export async function openPage(tx: Tx, id: ConversationId, page: OpenedPage) {
  const chat = await tx.doc(ChatDoc, id)
  chat.destination = { ...page, id: (chat.destination?.id ?? 0) + 1 }
}

// WHY: Chats from before the assistant opened pages hold their app draft only in app. Id 0 never opens by itself.
export function destinationOf({ app, destination }: Pick<Chat, 'app' | 'destination'>): Schemas['AssistantDestination'] | null {
  if (destination) return structuredClone(destination)
  return app ? { id: 0, page: 'app', app_id: app.id } : null
}

export function titleOf(text: string): string {
  const line = text.trim().split('\n')[0] ?? ''
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line
}

export async function recordTurn(tx: Tx, id: ConversationId, caller: AgentCaller, at: number, title?: string) {
  const chat = await tx.doc(ChatDoc, id)
  if (title !== undefined) chat.title = title
  chat.caller = { ...caller, permissions: [...caller.permissions], at }
  const list = await tx.doc(ChatList, caller.userId, null)
  list.chats = [{ id, title: chat.title, at }, ...list.chats.filter((other) => other.id !== id)].slice(0, MAX_LISTED)
}

const isoOf = (timestamp: number) => new Date(timestamp).toISOString()

function textOf(content: AssistantMessage['content']): string {
  return content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n').trim()
}

function readAnswer(id: string, { content, timestamp }: AssistantMessage, failures: ReadonlyMap<string, boolean>, running: boolean): Message[] {
  const created_at = isoOf(timestamp)
  const text = textOf(content)
  const steps = content.flatMap((block): Message[] => {
    if (block.type !== 'toolCall') return []
    const failed = failures.get(block.id)
    const state = failed === undefined ? (running ? 'running' : 'failed') : failed ? 'failed' : 'done'
    return [{ id: block.id, kind: 'step', text: '', tool: block.name, state, created_at }]
  })
  const state = id === LIVE ? 'running' : 'done'
  return text ? [{ id, kind: 'assistant', text, tool: null, state, created_at }, ...steps] : steps
}

export function readMessages(entries: readonly EntryRecord[], live: Readonly<LiveState> | undefined): Message[] {
  const failures = new Map(
    entries.flatMap((entry) =>
      ToolResultEntry.is(entry)
        ? (entry.model ?? []).flatMap((message) => (message.role === 'toolResult' ? [[message.toolCallId, message.isError] as const] : []))
        : [],
    ),
  )
  const running = live?.run !== undefined
  const messages = entries.flatMap((entry): Message[] => {
    const [message] = entry.model ?? []
    if (UserEntry.is(entry) && message?.role === 'user') {
      const { content } = message
      const last = typeof content === 'string' ? content : content.at(-1)
      const text = typeof last === 'string' ? last : last?.type === 'text' ? last.text : ''
      return [{ id: String(entry.id), kind: 'person', text, tool: null, state: 'done', created_at: isoOf(message.timestamp) }]
    }
    return AssistantEntry.is(entry) && message?.role === 'assistant' ? readAnswer(String(entry.id), message, failures, running) : []
  })
  const partial = live?.generation?.message
  // WHY: The state is read before the messages, so an answer can be stored by now and still be in the state.
  const stored = entries.some((entry) => AssistantEntry.is(entry) && entry.model?.[0]?.timestamp === partial?.timestamp)
  return partial && !stored ? [...messages, ...readAnswer(LIVE, partial as AssistantMessage, failures, true)] : messages
}

export function readProblem(live: Readonly<LiveState> | undefined): Schemas['AssistantChat']['problem'] {
  const failure = live?.run ? undefined : live?.runFailure
  if (!failure) return null
  if (failure.reason === 'aborted') return 'stopped'
  if (failure.reason === 'turn_limit') return 'too_long'
  return failure.detail === BUDGET_SPENT ? 'budget_spent' : 'failed'
}
