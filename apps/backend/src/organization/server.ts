import { Effect } from 'effect'
import type { Hono } from 'hono'
import type { EnvBindings } from '../env.ts'
import type { EffectRuntime } from '../http/runtime.ts'
import { createOrganizationApp } from './app.ts'
import type { Caller } from './caller.ts'
import {
  applyMigrations,
  type OrganizationMigrations,
  pendingMigrations,
  type SchemaStatus,
  schemaStatus,
} from './db/migrator.ts'
import { nextJobRunAt } from './jobs/queue.ts'
import { runDueJobs } from './jobs/run.ts'
import { type AppContext, type AppServices, createOrganizationRuntime } from './runtime.ts'

export interface OrganizationServerOptions {
  storage: DurableObjectStorage
  env: EnvBindings
  migrations: OrganizationMigrations
  now?: () => Date
}

export class OrganizationServer {
  readonly #storage: DurableObjectStorage
  readonly #migrations: OrganizationMigrations
  readonly #now: () => Date
  readonly #runtime: EffectRuntime<AppServices>
  readonly #app: Hono<AppContext>

  constructor({ storage, env, migrations, now = () => new Date() }: OrganizationServerOptions) {
    this.#storage = storage
    this.#migrations = migrations
    this.#now = now
    this.#runtime = createOrganizationRuntime(env, storage, now)
    this.#app = createOrganizationApp(this.#runtime)
  }

  async start(readRestorePoint: () => Promise<string | null>): Promise<void> {
    if (pendingMigrations(this.#storage, this.#migrations).length > 0) {
      const restorePoint = schemaStatus(this.#storage).version ? await readRestorePoint() : null
      applyMigrations(this.#storage, this.#migrations, { nowIso: this.#now().toISOString(), restorePoint })
    }
    await this.#scheduleAlarm()
  }

  async handle(request: Request, caller: Caller): Promise<Response> {
    const response = await this.#app.fetch(request, { caller })
    await this.#scheduleAlarm()
    return response
  }

  async alarm(): Promise<void> {
    await this.#runtime.runPromise(runDueJobs())
    await this.#scheduleAlarm()
  }

  status(): SchemaStatus {
    return schemaStatus(this.#storage)
  }

  async #scheduleAlarm(): Promise<void> {
    const runAt = await this.#runtime.runPromise(nextJobRunAt().pipe(Effect.map((at) => (at ? Date.parse(at) : null))))
    const scheduled = await this.#storage.getAlarm()
    if (runAt !== null && (scheduled === null || runAt < scheduled)) await this.#storage.setAlarm(runAt)
  }
}
