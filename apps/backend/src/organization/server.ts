import { Cause, Effect, Exit, Option } from 'effect'
import type { Hono } from 'hono'
import type { EnvBindings } from '../env.ts'
import { ApiError } from '../http/errors.ts'
import type { EffectRuntime } from '../http/runtime.ts'
import { createOrganizationApp } from './app.ts'
import type { AgentCaller, AgentToolAnswer, Caller } from './caller.ts'
import {
  applyMigrations,
  type OrganizationMigrations,
  pendingMigrations,
  type SchemaStatus,
  schemaStatus,
} from './db/migrator.ts'
import { loadStandingVersions } from './domain/apps/index.ts'
import { runAppTool } from './domain/apps/tools.ts'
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
  #scheduling: Promise<void> = Promise.resolve()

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

  async runAgentTool(caller: AgentCaller, name: string, input: unknown): Promise<AgentToolAnswer> {
    const exit = await this.#runtime.runPromiseExit(
      runAppTool({ ...caller, nowIso: this.#now().toISOString() }, name, input),
    )
    if (Exit.isSuccess(exit)) return { ok: true, data: exit.value }
    const error = Cause.findErrorOption(exit.cause)
    if (Option.isSome(error) && error.value instanceof ApiError) {
      const { message, details = {} } = error.value
      return { ok: false, message, details: Object.fromEntries(Object.entries(details).map(([key, texts]) => [key, [...texts]])) }
    }
    console.error(Cause.pretty(exit.cause))
    return { ok: false, message: 'Something went wrong.', details: {} }
  }

  standingShapeVersions(organizationId: string): Promise<number[]> {
    return this.#runtime.runPromise(loadStandingVersions(organizationId))
  }

  async alarm(): Promise<void> {
    await this.#runtime.runPromise(runDueJobs())
    await this.#scheduleAlarm()
  }

  status(): SchemaStatus {
    return schemaStatus(this.#storage)
  }

  // WHY: The object handles requests and alarms side by side. One at a time, each reading the jobs last, no call can replace an earlier alarm with a later one.
  #scheduleAlarm(): Promise<void> {
    const next = this.#scheduling.then(() => this.#armAlarm())
    this.#scheduling = next.catch(() => undefined)
    return next
  }

  async #armAlarm(): Promise<void> {
    const scheduled = await this.#storage.getAlarm()
    const runAt = await this.#runtime.runPromise(nextJobRunAt().pipe(Effect.map((at) => (at ? Date.parse(at) : null))))
    if (runAt !== null && (scheduled === null || runAt < scheduled)) await this.#storage.setAlarm(runAt)
  }
}
