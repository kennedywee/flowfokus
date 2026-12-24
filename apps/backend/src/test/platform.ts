import { Database } from 'bun:sqlite'
import type { Provider } from '@earendil-works/pi-ai/models'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createApp } from '../app.ts'
import { AssistantServer } from '../assistant/server.ts'
import type { EnvBindings } from '../env.ts'
import { applyMigrations, type OrganizationMigrations } from '../organization/db/migrator.ts'
import { OrganizationServer } from '../organization/server.ts'
import { createTestD1, type TestD1 } from './d1.ts'
import { createTestStorage, type TestStorage } from './storage.ts'
import { forgetSigningKeys } from '../integrations/workos/jwt.ts'

const ROOT = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8')

export const CHAINSAW_ID = '00000000-0000-4000-8000-000000000001'
export const IRONGATE_ID = '00000000-0000-4000-8000-000000000101'

export function loadOrganizationMigrations(): OrganizationMigrations {
  const journal = JSON.parse(read('migrations/organization/meta/_journal.json')) as OrganizationMigrations['journal']
  return {
    journal,
    migrations: Object.fromEntries(
      journal.entries.map(({ idx, tag }) => [
        `m${String(idx).padStart(4, '0')}`,
        read(`migrations/organization/${tag}.sql`),
      ]),
    ),
  }
}

const migrations = loadOrganizationMigrations()

let migrated: Uint8Array | undefined

// WHY: Running every migration takes most of a test's setup time, so each test gets a copy of one migrated database.
export function createMigratedStorage(): TestStorage {
  if (!migrated) {
    const { sqlite, storage } = createTestStorage()
    applyMigrations(storage, migrations, { nowIso: '2026-01-01T00:00:00.000Z', restorePoint: null })
    migrated = sqlite.serialize()
    sqlite.close()
  }
  return createTestStorage(Database.deserialize(migrated))
}

interface TestAssistant {
  sqlite: Database
  server: Promise<AssistantServer>
  alarm: () => number | null
}

interface TestOrganization {
  sqlite: Database
  server: OrganizationServer
  alarm: () => number | null
}

export interface TestPlatform {
  app: ReturnType<typeof createApp>
  env: EnvBindings
  directory: Database
  directoryStats: TestD1['stats']
  organization: (id: string) => TestOrganization
  assistant: (id: string) => TestAssistant
  gym: Database
}

const openPlatforms: (() => void)[] = []

export function closeTestPlatforms(): void {
  forgetSigningKeys()
  while (openPlatforms.length > 0) openPlatforms.pop()?.()
}

export function createTestPlatform(
  options: { now?: () => Date; env?: Partial<EnvBindings>; seed?: boolean; model?: Provider } = {},
): TestPlatform {
  const d1 = createTestD1()
  const organizations = new Map<string, TestOrganization>()
  const assistants = new Map<string, TestAssistant>()
  const env: EnvBindings = {
    DB: d1.d1,
    ORGANIZATIONS: {
      getByName: (id) => {
        const { server } = organization(id)
        return {
          handle: (request, caller) => server.handle(request, structuredClone(caller)),
          standingShapeVersions: (id) => server.standingShapeVersions(id),
          runAgentTool: async (caller, name, input) =>
            structuredClone(await server.runAgentTool(structuredClone(caller), name, structuredClone(input))),
          status: () => Promise.resolve(server.status()),
        }
      },
    },
    ASSISTANTS: {
      getByName: (id) => {
        const { server } = assistant(id)
        return {
          overview: async (userId) => (await server).overview(userId),
          start: async (caller, input) => structuredClone(await (await server).start(structuredClone(caller), input)),
          read: async (userId, chatId) => structuredClone(await (await server).read(userId, chatId)),
          send: async (caller, chatId, input) => structuredClone(await (await server).send(structuredClone(caller), chatId, input)),
          stop: async (userId, chatId) => structuredClone(await (await server).stop(userId, chatId)),
          claimChange: async (userId, chatId, changeId) => structuredClone(await (await server).claimChange(userId, chatId, changeId)),
          readChange: async (userId, chatId, changeId) => structuredClone(await (await server).readChange(userId, chatId, changeId)),
          settleChange: async (caller, chatId, changeId, answer) =>
            structuredClone(await (await server).settleChange(structuredClone(caller), chatId, changeId, structuredClone(answer))),
          dismissChange: async (userId, chatId, changeId) => structuredClone(await (await server).dismissChange(userId, chatId, changeId)),
          saveDraft: async (userId, chatId, draftId) => structuredClone(await (await server).saveDraft(userId, chatId, draftId)),
        }
      },
    },
    FLOWFOKUS_ENV: 'test',
    ...options.env,
  }

  function organization(id: string): TestOrganization {
    const existing = organizations.get(id)
    if (existing) return existing
    const { sqlite, storage, alarm } = createMigratedStorage()
    const server = new OrganizationServer({ storage, env, migrations, now: options.now })
    void server.start(() => Promise.resolve(null))
    const created = { sqlite, server, alarm }
    organizations.set(id, created)
    return created
  }

  function assistant(id: string): TestAssistant {
    const existing = assistants.get(id)
    if (existing) return existing
    const { sqlite, storage, alarm } = createTestStorage()
    const server = new AssistantServer({ storage, env, onFailure: () => undefined, now: options.now, provider: options.model })
    const created = { sqlite, server: server.open().then(() => server), alarm }
    assistants.set(id, created)
    return created
  }

  if (options.seed !== false) {
    d1.sqlite.exec(read('seeds/directory.sql'))
    organization(CHAINSAW_ID).sqlite.exec(read('seeds/organizations/chainsaw.sql'))
    organization(IRONGATE_ID).sqlite.exec(read('seeds/organizations/irongate.sql'))
  }

  openPlatforms.push(() => {
    d1.close()
    for (const { sqlite } of organizations.values()) sqlite.close()
    for (const { server } of assistants.values()) void server.then((open) => open.close())
  })

  return {
    app: createApp({ now: options.now }),
    env,
    directory: d1.sqlite,
    directoryStats: d1.stats,
    organization,
    assistant,
    get gym() {
      return organization(CHAINSAW_ID).sqlite
    },
  }
}
