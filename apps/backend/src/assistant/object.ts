import { DurableObject } from 'cloudflare:workers'
import type { Provider } from '@earendil-works/pi-ai/models'
import type { EnvBindings } from '../env.ts'
import type { StaffAnswer } from '../gateway/as-staff.ts'
import type { AgentCaller } from '../organization/caller.ts'
import { AssistantServer } from './server.ts'
import type { AssistantStub, ChatInput } from './stub.ts'

export class AssistantObject extends DurableObject<EnvBindings> implements AssistantStub {
  readonly #server: AssistantServer

  constructor(ctx: DurableObjectState, env: EnvBindings, provider?: Provider) {
    super(ctx, env)
    this.#server = new AssistantServer({
      storage: ctx.storage,
      env,
      provider,
      onFailure: () => ctx.abort('The assistant could not use its storage.'),
    })
    void ctx.blockConcurrencyWhile(() => this.#server.open())
  }

  async overview(userId: string) {
    return this.#server.overview(userId)
  }

  async start(caller: AgentCaller, input: ChatInput) {
    return this.#server.start(caller, input)
  }

  async read(userId: string, chatId: string) {
    return this.#server.read(userId, chatId)
  }

  async send(caller: AgentCaller, chatId: string, input: ChatInput) {
    return this.#server.send(caller, chatId, input)
  }

  async stop(userId: string, chatId: string) {
    return this.#server.stop(userId, chatId)
  }

  async claimChange(userId: string, chatId: string, changeId: string) {
    return this.#server.claimChange(userId, chatId, changeId)
  }

  async readChange(userId: string, chatId: string, changeId: string) {
    return this.#server.readChange(userId, chatId, changeId)
  }

  async settleChange(caller: AgentCaller, chatId: string, changeId: string, answer: StaffAnswer) {
    return this.#server.settleChange(caller, chatId, changeId, answer)
  }

  async dismissChange(userId: string, chatId: string, changeId: string) {
    return this.#server.dismissChange(userId, chatId, changeId)
  }

  async saveDraft(userId: string, chatId: string, draftId: string) {
    return this.#server.saveDraft(userId, chatId, draftId)
  }

  override async alarm(): Promise<void> {
    await this.#server.alarm()
  }
}
