import { DurableObject } from 'cloudflare:workers'
import migrations from '../../migrations/organization/migrations.js'
import type { EnvBindings } from '../env.ts'
import type { Caller, OrganizationStub } from './caller.ts'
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

  async status(): Promise<SchemaStatus> {
    return this.#server.status()
  }

  override async alarm(): Promise<void> {
    await this.#server.alarm()
  }
}
