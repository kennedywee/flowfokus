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
import type { Prepared } from './changes.ts'
import type { OpenedPage } from '../organization/domain/apps/page-tools.ts'
import { BUDGET_SPENT } from './model.ts'

const MAX_LISTED = 20
const MAX_TITLE = 80
const MAX_READS = 30
const MAX_CHANGES = 30
const CHANGE_LASTS_MS = 24 * 60 * 60 * 1000
// WHY: A confirmation that was cut off can be sent again. Its key keeps a sale or a payment from being recorded twice.
const CLAIM_LASTS_MS = 60_000
const LIVE = 'live'

type Message = Schemas['AssistantMessage']

type StoredChange = Prepared & {
  id: string
  state: 'waiting' | 'running' | 'done' | 'failed' | 'dismissed'
  problem: string | null
  result: string | null
  // WHY: The model hears about each decision once, with the next message.
  told: boolean
  turn: number
  at: number
  shapeRevision?: number
  shapeVersion?: number
  pages?: Schemas['AssistantPreviewPage'][]
  undone?: boolean
}

type Chat = {
  title: string
  caller: (AgentCaller & { at: number }) | null
  app: { id: string; revision: number } | null
  destination?: Schemas['AssistantDestination']
  reads?: string[]
  changes?: StoredChange[]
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

export async function markSaved(tx: Tx, id: ConversationId, draftId: string) {
  const { destination } = await tx.doc(ChatDoc, id)
  if (destination?.page.startsWith('new_') && String(destination.id) === draftId) destination.saved = true
}

// WHY: Chats from before the assistant opened pages hold their app draft only in app. Id 0 never opens by itself.
export function destinationOf({ app, destination }: Pick<Chat, 'app' | 'destination'>): Schemas['AssistantDestination'] | null {
  if (destination) return structuredClone(destination)
  return app ? { id: 0, page: 'app', app_id: app.id } : null
}

export async function recordRead(tx: Tx, id: ConversationId, path: string) {
  const chat = await tx.doc(ChatDoc, id)
  chat.reads = [path, ...(chat.reads ?? []).filter((other) => other !== path)].slice(0, MAX_READS)
}

export async function offerChange(tx: Tx, id: ConversationId, callId: string, prepared: Prepared & Pick<StoredChange, 'pages'>, at: number): Promise<string[]> {
  const chat = await tx.doc(ChatDoc, id)
  const turn = chat.caller?.at ?? at
  const others = (chat.changes ?? []).filter((change) => change.id !== callId)
  // WHY: A correction can name another record, so no earlier card stays open beside a newer one.
  const replaced = others.filter((other) => isWaiting(other, at) && other.turn !== turn)
  for (const other of replaced) {
    other.state = 'dismissed'
    other.told = true
  }
  const change: StoredChange = { ...prepared, id: callId, state: 'waiting', problem: null, result: null, told: false, turn, at }
  chat.changes = [...others, change].slice(-MAX_CHANGES)
  return replaced.map(({ title, facts }) => JSON.stringify({ title, facts }))
}

export const isWaiting = ({ state, at }: StoredChange, now: number) => state === 'waiting' && now - at < CHANGE_LASTS_MS
export const isCutOff = ({ state, at }: StoredChange, now: number) => state === 'running' && now - at > CLAIM_LASTS_MS

function shownState(change: StoredChange, now: number): StoredChange['state'] {
  if (isCutOff(change, now)) return 'waiting'
  return change.state === 'waiting' && !isWaiting(change, now) ? 'dismissed' : change.state
}

export async function recordDone(tx: Tx, id: ConversationId, callId: string, done: Pick<StoredChange, 'title' | 'facts' | 'shapeRevision' | 'shapeVersion'>, at: number) {
  const chat = await tx.doc(ChatDoc, id)
  const request = { method: '', path: '', body: null, key: '' }
  const change: StoredChange = { ...done, destructive: false, request, id: callId, state: 'done', problem: null, result: null, told: true, turn: chat.caller?.at ?? at, at }
  chat.changes = [...(chat.changes ?? []).filter((other) => other.id !== callId), change].slice(-MAX_CHANGES)
}

const OUTCOME = {
  done: 'The person confirmed this change, and it is made.',
  failed: 'The person confirmed this change, but it was refused. Nothing changed.',
  dismissed: 'The person dismissed this change. Nothing changed.',
}

export function takeOutcomes(changes: StoredChange[] = []): string[] {
  return changes.flatMap((change) => {
    if (change.told || change.state === 'waiting' || change.state === 'running') return []
    change.told = true
    const { title, facts, problem, result } = change
    return [`${OUTCOME[change.state]} ${JSON.stringify({ title, facts, problem, result })}`]
  })
}

export const madeShape = (changes: readonly Pick<StoredChange, 'shapeVersion'>[] = []) => changes.some(({ shapeVersion }) => shapeVersion !== undefined)

// WHY: A person can undo a change in Customize or in another chat, so the versions that still count say it, not the button.
export function takeUndone(changes: StoredChange[] = [], standing: readonly number[]): string[] {
  return changes.flatMap((change) => {
    const { title, facts, shapeVersion, undone: before = false } = change
    if (shapeVersion === undefined) return []
    const undone = !standing.includes(shapeVersion)
    if (undone === before) return []
    change.undone = undone
    return [`${undone ? 'This change was live, and then a person undid it. It is not live anymore.' : 'A person restored a version from after this change. Later changes can have replaced it, so read get_shape before you say that it is live.'} ${JSON.stringify({ title, facts })}`]
  })
}

const showChange = (change: StoredChange, now: number): Schemas['AssistantChange'] => ({
  id: change.id,
  title: change.title,
  facts: change.facts.map((fact) => ({ ...fact })),
  destructive: change.destructive,
  state: shownState(change, now),
  problem: change.problem,
  ...(change.pages?.length && shownState(change, now) === 'waiting' ? { preview_pages: change.pages.map((page) => ({ ...page })) } : {}),
  ...(change.shapeRevision === undefined ? {} : { shape_revision: change.shapeRevision }),
})

export const showChanges = (changes: readonly StoredChange[] = [], now: number) =>
  new Map(changes.map((change) => [change.id, showChange(change, now)]))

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

type Changes = ReadonlyMap<string, Schemas['AssistantChange']>

const isoOf = (timestamp: number) => new Date(timestamp).toISOString()

function textOf(content: AssistantMessage['content']): string {
  return content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n').trim()
}

function readAnswer(
  id: string,
  { content, timestamp }: AssistantMessage,
  { failures, changes, running }: { failures: ReadonlyMap<string, boolean>; changes: Changes; running: boolean },
): Message[] {
  const created_at = isoOf(timestamp)
  const text = textOf(content)
  const steps = content.flatMap((block): Message[] => {
    if (block.type !== 'toolCall') return []
    const failed = failures.get(block.id)
    const state = failed === undefined ? (running ? 'running' : 'failed') : failed ? 'failed' : 'done'
    return [{ id: block.id, kind: 'step', text: '', tool: block.name, state, change: changes.get(block.id) ?? null, created_at }]
  })
  const state = id === LIVE ? 'running' : 'done'
  return text ? [{ id, kind: 'assistant', text, tool: null, state, change: null, created_at }, ...steps] : steps
}

export function readMessages(entries: readonly EntryRecord[], live: Readonly<LiveState> | undefined, changes: Changes): Message[] {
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
      return [{ id: String(entry.id), kind: 'person', text, tool: null, state: 'done', change: null, created_at: isoOf(message.timestamp) }]
    }
    return AssistantEntry.is(entry) && message?.role === 'assistant' ? readAnswer(String(entry.id), message, { failures, changes, running }) : []
  })
  const partial = live?.generation?.message
  // WHY: The state is read before the messages, so an answer can be stored by now and still be in the state.
  const stored = entries.some((entry) => AssistantEntry.is(entry) && entry.model?.[0]?.timestamp === partial?.timestamp)
  return partial && !stored ? [...messages, ...readAnswer(LIVE, partial as AssistantMessage, { failures, changes, running: true })] : messages
}

export function readProblem(live: Readonly<LiveState> | undefined): Schemas['AssistantChat']['problem'] {
  const failure = live?.run ? undefined : live?.runFailure
  if (!failure) return null
  if (failure.reason === 'aborted') return 'stopped'
  if (failure.reason === 'turn_limit') return 'too_long'
  return failure.detail === BUDGET_SPENT ? 'budget_spent' : 'failed'
}
