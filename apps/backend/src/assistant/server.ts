import type { Provider } from '@earendil-works/pi-ai/models'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import {
  type Conversation,
  ConversationBusy,
  type ConversationId,
  createRegistry,
  defineExtension,
  Harness,
  type HarnessOptions,
  LiveDoc,
  section,
  type UserInput,
  type Wake,
} from '@earendil-works/pi-durable'
import { openDurableObjectSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/cloudflare'
import type { EnvBindings } from '../env.ts'
import type { AgentCaller } from '../organization/caller.ts'
import { Budget } from './budget.ts'
import { ChatDoc, ChatList, ChatRequest, readMessages, readProblem, recordTurn, titleOf } from './chats.ts'
import { INSTRUCTIONS } from './instructions.ts'
import { createAssistantModels, modelRef } from './model.ts'
import type { AssistantStub, ChatAnswer, ChatInput } from './stub.ts'
import { createAssistantTools } from './tools.ts'

// WHY: A Durable Object can stop at any time. While an answer is in progress, the alarm wakes it to continue.
const HEARTBEAT_MS = 60_000
const MAX_TOOL_ROUNDS = 24
const MAX_ENTRIES = 200

export interface AssistantServerOptions {
  storage: DurableObjectStorage
  env: EnvBindings
  onFailure: () => void
  now?: () => Date
  provider?: Provider
}

const DAY = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' } as const

const contentOf = ({ text, appId }: ChatInput, now: Date, timeZone: string): UserInput => [
  { type: 'text', text: `Today is ${now.toLocaleDateString('en-GB', { ...DAY, timeZone })}.` },
  ...(appId ? [{ type: 'text' as const, text: `This chat is about the app ${appId}.` }] : []),
  { type: 'text', text },
]

export class AssistantServer implements AssistantStub {
  readonly #storage: DurableObjectStorage
  readonly #env: EnvBindings
  readonly #now: () => Date
  readonly #onFailure: () => void
  readonly #budget: Budget
  readonly #options: HarnessOptions
  #harness: Harness | null = null
  #arming: Promise<void> = Promise.resolve()

  constructor({ storage, env, onFailure, now = () => new Date(), provider }: AssistantServerOptions) {
    this.#storage = storage
    this.#env = env
    this.#now = now
    this.#onFailure = onFailure
    this.#budget = new Budget(() => this.#pi, now)
    const tools = createAssistantTools(env.ORGANIZATIONS)
    const extension = defineExtension({
      name: 'flowfokus-apps',
      tools,
      sections: [section('role', () => INSTRUCTIONS, { tag: false })],
    })
    const registry = createRegistry()
    registry.install(extension)
    this.#options = {
      models: createAssistantModels(env, this.#budget, provider),
      registry,
      identity: { attribution: null },
      settings: { extensions: [extension], stream: { maxRetries: 0, cacheRetention: 'short' } },
      now: () => now().getTime(),
      onWake: (wake) => void this.#arm(wake).catch(onFailure),
      onReport: ({ error, kind }) => console.error(`Assistant: ${kind}`, error),
    }
  }

  async open(): Promise<void> {
    await this.#storage.setAlarm(this.#now().getTime() + HEARTBEAT_MS)
    const storage = await openDurableObjectSqliteStorage(this.#storage, { prefix: 'pi_' })
    const harness = await Harness.open(storage, this.#options, BACKGROUND_CONTEXT)
    this.#harness = harness
    void harness.closed.then(({ kind }) => {
      if (kind === 'failed') this.#onFailure()
    })
    await this.#arm(harness.wake())
    harness.resume()
  }

  async close(): Promise<void> {
    await this.#harness?.close(BACKGROUND_CONTEXT)
  }

  async alarm(): Promise<void> {
    await this.#arm({ active: true })
    this.#pi.resume()
    await this.#arm(this.#pi.wake())
  }

  async overview(userId: string) {
    const list = await this.#pi.snapshot(ChatList, userId, BACKGROUND_CONTEXT)
    return {
      budget: await this.#budget.overview(),
      chats: (list?.chats ?? []).map(({ id, title, at }) => ({ id: String(id), title, updated_at: new Date(at).toISOString() })),
    }
  }

  async start(caller: AgentCaller, input: ChatInput): Promise<ChatAnswer> {
    const request = `${caller.userId}:${input.requestId}`
    const known = await this.#pi.snapshot(ChatRequest, request, BACKGROUND_CONTEXT)
    if (!known?.chatId && (await this.#budget.remainingUsd()) <= 0) return { ok: false, reason: 'budget_spent' }
    const id = await this.#pi.commit(async (tx) => {
      const receipt = await tx.doc(ChatRequest, request, null)
      if (receipt.chatId !== null) return receipt.chatId
      const { id: created } = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      receipt.chatId = created
      await recordTurn(tx, created, caller, this.#now().getTime(), titleOf(input.text))
      return created
    }, BACKGROUND_CONTEXT)
    return this.send(caller, String(id), input)
  }

  async read(userId: string, chatId: string): Promise<ChatAnswer> {
    const conversation = await this.#find(userId, chatId)
    return conversation ? this.#describe(conversation) : { ok: false, reason: 'not_found' }
  }

  async send(caller: AgentCaller, chatId: string, input: ChatInput): Promise<ChatAnswer> {
    const conversation = await this.#find(caller.userId, chatId)
    if (!conversation) return { ok: false, reason: 'not_found' }
    const known = await this.#pi.commit((tx) => tx.submissionByRequest(conversation.id, input.requestId), BACKGROUND_CONTEXT)
    if (known) return this.#describe(conversation)
    if ((await this.#budget.remainingUsd()) <= 0) return { ok: false, reason: 'budget_spent' }
    await conversation.configure(
      { model: modelRef(this.#env), thinkingLevel: 'medium', maxTurns: MAX_TOOL_ROUNDS },
      BACKGROUND_CONTEXT,
    )
    await this.#arm({ active: true })
    try {
      await conversation.commit(async (tx) => {
        await recordTurn(tx, conversation.id, caller, this.#now().getTime())
        await conversation.admit(tx, {
          type: 'input',
          content: contentOf(input, this.#now(), caller.timezone),
          requestId: input.requestId,
          whenBusy: 'reject',
        })
      }, BACKGROUND_CONTEXT)
    } catch (error) {
      if (error instanceof ConversationBusy) return { ok: false, reason: 'busy' }
      throw error
    }
    return this.#describe(conversation)
  }

  async stop(userId: string, chatId: string): Promise<ChatAnswer> {
    const conversation = await this.#find(userId, chatId)
    if (!conversation) return { ok: false, reason: 'not_found' }
    await conversation.abort(BACKGROUND_CONTEXT)
    return this.#describe(conversation)
  }

  get #pi(): Harness {
    if (!this.#harness) throw new Error('The assistant is not open.')
    return this.#harness
  }

  async #find(userId: string, chatId: string): Promise<Conversation | null> {
    const id = Number(chatId) as ConversationId
    const conversation = await this.#pi.conversation(id, BACKGROUND_CONTEXT)
    if (!conversation) return null
    const chat = await this.#pi.snapshot(ChatDoc, id, BACKGROUND_CONTEXT)
    return chat?.caller?.userId === userId ? conversation : null
  }

  async #describe(conversation: Conversation): Promise<ChatAnswer> {
    const { id } = conversation
    // WHY: The portal stops reading an idle chat, so the state is read before the messages and never newer than them.
    const live = await this.#pi.snapshot(LiveDoc, id, BACKGROUND_CONTEXT)
    const page = await conversation.entries({ order: 'descending' }, MAX_ENTRIES, undefined, BACKGROUND_CONTEXT)
    const chat = await this.#pi.snapshot(ChatDoc, id, BACKGROUND_CONTEXT)
    return {
      ok: true,
      data: {
        id: String(id),
        title: chat?.title ?? '',
        state: live?.run ? 'working' : 'idle',
        problem: readProblem(live),
        app: chat?.app ? { ...chat.app } : null,
        destination: chat?.destination ? structuredClone(chat.destination) : null,
        messages: readMessages([...page.items].reverse(), live),
      },
    }
  }

  // WHY: One write at a time, so an older wake never replaces a newer one.
  #arm({ active, at }: Wake): Promise<void> {
    const next = this.#arming.then(async () => {
      const times = [active ? this.#now().getTime() + HEARTBEAT_MS : undefined, at].filter((time) => time !== undefined)
      if (times.length > 0) await this.#storage.setAlarm(Math.min(...times))
      else await this.#storage.deleteAlarm()
    })
    this.#arming = next.catch(() => undefined)
    return next
  }
}
