import type { Database } from 'bun:sqlite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createApp } from '../app.ts'
import type { EnvBindings } from '../env.ts'
import type { OrganizationMigrations } from '../organization/db/migrator.ts'
import { OrganizationServer } from '../organization/server.ts'
import { createTestD1, type TestD1 } from './d1.ts'
import { createTestStorage } from './storage.ts'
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
  gym: Database
}

const openPlatforms: (() => void)[] = []

export function closeTestPlatforms(): void {
  forgetSigningKeys()
  while (openPlatforms.length > 0) openPlatforms.pop()?.()
}

export function createTestPlatform(
  options: { now?: () => Date; env?: Partial<EnvBindings>; seed?: boolean } = {},
): TestPlatform {
  const d1 = createTestD1()
  const organizations = new Map<string, TestOrganization>()
  const env: EnvBindings = {
    DB: d1.d1,
    ORGANIZATIONS: {
      getByName: (id) => {
        const { server } = organization(id)
        return {
          handle: (request, caller) => server.handle(request, structuredClone(caller)),
          status: () => Promise.resolve(server.status()),
        }
      },
    },
    FLOWFOKUS_ENV: 'test',
    ...options.env,
  }

  function organization(id: string): TestOrganization {
    const existing = organizations.get(id)
    if (existing) return existing
    const { sqlite, storage, alarm } = createTestStorage()
    const server = new OrganizationServer({ storage, env, migrations, now: options.now })
    void server.start(() => Promise.resolve(null))
    const created = { sqlite, server, alarm }
    organizations.set(id, created)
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
  })

  return {
    app: createApp({ now: options.now }),
    env,
    directory: d1.sqlite,
    directoryStats: d1.stats,
    organization,
    get gym() {
      return organization(CHAINSAW_ID).sqlite
    },
  }
}
