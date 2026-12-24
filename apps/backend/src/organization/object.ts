import { DurableObject } from 'cloudflare:workers'
import migrations from '../../migrations/organization/migrations.js'
import type { EnvBindings } from '../env.ts'
import type { AgentCaller, AgentToolAnswer, Caller, OrganizationStub } from './caller.ts'
import type { SchemaStatus } from './db/migrator.ts'
import { OrganizationServer } from './server.ts'

export class OrganizationObject extends DurableObject<EnvBindings> implements OrganizationStub {
  readonly #server: OrganizationServer

  constructor(ctx: DurableObjectState, env: EnvBindings) {
    super(ctx, env)
    this.#server = new OrganizationServer({ storage: ctx.storage, env, migrations })
    void ctx.blockConcurrencyWhile(() => this.#server.start(() => ctx.storage.getCurrentBookmark()))
  }

  async handle(request: Request, caller: Caller): Promise<Response> {
    return this.#server.handle(request, caller)
  }

  async runAgentTool(caller: AgentCaller, name: string, input: unknown): Promise<AgentToolAnswer> {
    return this.#server.runAgentTool(caller, name, input)
  }

  async standingShapeVersions(organizationId: string): Promise<number[]> {
    return this.#server.standingShapeVersions(organizationId)
  }

  async status(): Promise<SchemaStatus> {
    return this.#server.status()
  }

  override async alarm(): Promise<void> {
    await this.#server.alarm()
  }
}
